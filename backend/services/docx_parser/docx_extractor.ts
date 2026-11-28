import crypto from 'node:crypto';
import path from 'node:path';
import JSZip from 'jszip';
import { XMLParser } from 'fast-xml-parser';
import type {
  ExtractedBlock,
  ExtractedDocument,
  ExtractedLine,
  ExtractedPage,
  ExtractedRawAsset,
} from '../document_processing/types.ts';

interface OrderedXmlNode {
  [key: string]: unknown;
  ':@'?: Record<string, string>;
}

function getAttr(node: OrderedXmlNode, attrName: string): string | undefined {
  const attrs = node[':@'];
  if (!attrs) return undefined;
  return attrs[`@_${attrName}`] ?? attrs[attrName];
}

function getChildren(node: OrderedXmlNode, tagName: string): OrderedXmlNode[] {
  const val = node[tagName];
  if (Array.isArray(val)) return val as OrderedXmlNode[];
  return [];
}

function findDescendants(nodes: OrderedXmlNode[], tagName: string): OrderedXmlNode[] {
  const found: OrderedXmlNode[] = [];
  for (const node of nodes) {
    if (tagName in node) {
      found.push(node);
    }
    for (const key of Object.keys(node)) {
      if (key === ':@' || key === '#text') continue;
      const val = node[key];
      if (Array.isArray(val)) {
        found.push(...findDescendants(val as OrderedXmlNode[], tagName));
      }
    }
  }
  return found;
}

function extractParagraphTextAndRefs(
  pChildren: OrderedXmlNode[],
  styleHeadings: Set<string>,
  numCounters: Map<string, number>
): {
  text: string;
  headingLevel?: number;
  isBold: boolean;
  embedRelIds: string[];
  hasPageBreak: boolean;
} {
  let headingLevel: number | undefined;
  let isBold = false;
  let numPrefix = '';
  const embedRelIds: string[] = [];
  let hasPageBreak = false;

  // Inspect paragraph properties <w:pPr>
  for (const child of pChildren) {
    if ('w:pPr' in child) {
      const pPr = getChildren(child, 'w:pPr');
      const pStyleNodes = findDescendants(pPr, 'w:pStyle');
      for (const ps of pStyleNodes) {
        const val = getAttr(ps, 'w:val') || '';
        const match = val.match(/Heading(\d)/i);
        if (match) {
          headingLevel = Number(match[1]);
        } else if (styleHeadings.has(val)) {
          headingLevel = 2;
        }
      }
      const numPrNodes = findDescendants(pPr, 'w:numPr');
      if (numPrNodes.length > 0) {
        const numIdNode = findDescendants(numPrNodes, 'w:numId')[0];
        const ilvlNode = findDescendants(numPrNodes, 'w:ilvl')[0];
        const numId = numIdNode ? getAttr(numIdNode, 'w:val') : undefined;
        const ilvl = ilvlNode ? getAttr(ilvlNode, 'w:val') ?? '0' : '0';
        if (numId && numId !== '0') {
          const counterKey = `${numId}:${ilvl}`;
          const nextVal = (numCounters.get(counterKey) ?? 0) + 1;
          numCounters.set(counterKey, nextVal);
          numPrefix = ilvl === '0' ? `${nextVal}. ` : `${String.fromCharCode(64 + nextVal)}. `;
        }
      }
    }
  }

  let text = '';
  const walkRunContent = (nodes: OrderedXmlNode[], runBold: boolean) => {
    for (const node of nodes) {
      if ('w:t' in node) {
        const tChildren = getChildren(node, 'w:t');
        for (const tc of tChildren) {
          if (typeof tc['#text'] === 'string') {
            text += tc['#text'];
          } else if (typeof tc['#text'] === 'number') {
            text += String(tc['#text']);
          }
        }
        if (runBold) isBold = true;
      } else if ('w:tab' in node) {
        text += '   ';
      } else if ('w:br' in node) {
        const brType = getAttr(node, 'w:type');
        if (brType === 'page') {
          hasPageBreak = true;
        } else {
          text += '\n';
        }
      } else if ('a:blip' in node) {
        const rEmbed = getAttr(node, 'r:embed');
        if (rEmbed) embedRelIds.push(rEmbed);
      } else if ('v:imagedata' in node) {
        const rId = getAttr(node, 'r:id');
        if (rId) embedRelIds.push(rId);
      } else {
        for (const key of Object.keys(node)) {
          if (key === ':@' || key === '#text') continue;
          const val = node[key];
          if (Array.isArray(val)) {
            walkRunContent(val as OrderedXmlNode[], runBold);
          }
        }
      }
    }
  };

  for (const child of pChildren) {
    if ('w:r' in child) {
      const rNodes = getChildren(child, 'w:r');
      const rPr = rNodes.find((n) => 'w:rPr' in n);
      const runBold = rPr ? findDescendants([rPr], 'w:b').length > 0 : false;
      walkRunContent(rNodes, runBold);
    } else if ('w:hyperlink' in child) {
      walkRunContent(getChildren(child, 'w:hyperlink'), false);
    } else if ('w:sdt' in child) {
      walkRunContent(getChildren(child, 'w:sdt'), false);
    }
  }

  const trimmed = text.trim();
  const finalText = trimmed && numPrefix && !/^\d+[.)]\s/.test(trimmed)
    ? `${numPrefix}${trimmed}`
    : trimmed;

  return { text: finalText, headingLevel, isBold, embedRelIds, hasPageBreak };
}

function guessMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.gif') return 'image/gif';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.mp3') return 'audio/mpeg';
  if (ext === '.wav') return 'audio/wav';
  if (ext === '.ogg') return 'audio/ogg';
  if (ext === '.m4a') return 'audio/mp4';
  return 'application/octet-stream';
}

export async function extractDocxDocument(
  buffer: Buffer,
  originalFilename: string
): Promise<ExtractedDocument> {
  const zip = await JSZip.loadAsync(buffer);
  const documentXmlFile = zip.file('word/document.xml');
  if (!documentXmlFile) {
    throw new Error('Invalid DOCX archive: missing word/document.xml');
  }

  const xmlParser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    preserveOrder: true,
    trimValues: false,
  });

  // Parse relationships for embedded media
  const relMap = new Map<string, string>();
  const relsFile = zip.file('word/_rels/document.xml.rels');
  if (relsFile) {
    const relsXml = await relsFile.async('string');
    const relParser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' });
    const parsedRels = relParser.parse(relsXml) as {
      Relationships?: { Relationship?: Array<Record<string, string>> | Record<string, string> };
    };
    const relList = parsedRels?.Relationships?.Relationship;
    const list = Array.isArray(relList) ? relList : relList ? [relList] : [];
    for (const rel of list) {
      if (rel['@_Id'] && rel['@_Target']) {
        relMap.set(rel['@_Id'], rel['@_Target']);
      }
    }
  }

  // Parse styles for heading detection
  const styleHeadings = new Set<string>(['Title', 'Subtitle', 'Heading1', 'Heading2', 'Heading3']);
  const stylesFile = zip.file('word/styles.xml');
  if (stylesFile) {
    const stylesXml = await stylesFile.async('string');
    const styleParser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' });
    const parsedStyles = styleParser.parse(stylesXml) as {
      'w:styles'?: { 'w:style'?: Array<{ '@_w:styleId'?: string; 'w:name'?: { '@_w:val'?: string } }> };
    };
    const styles = parsedStyles?.['w:styles']?.['w:style'];
    if (Array.isArray(styles)) {
      for (const st of styles) {
        const id = st['@_w:styleId'];
        const name = st['w:name']?.['@_w:val'] || '';
        if (id && /heading|title/i.test(name)) {
          styleHeadings.add(id);
        }
      }
    }
  }

  const docXml = await documentXmlFile.async('string');
  const docTree = xmlParser.parse(docXml) as OrderedXmlNode[];
  const docNode = docTree.find((n) => 'w:document' in n);
  const bodyNode = docNode
    ? getChildren(docNode, 'w:document').find((n) => 'w:body' in n)
    : undefined;

  if (!bodyNode) {
    throw new Error('Invalid DOCX structure: missing w:body');
  }

  const bodyChildren = getChildren(bodyNode, 'w:body');
  const blocks: ExtractedBlock[] = [];
  const assets: ExtractedRawAsset[] = [];
  const extractedMediaMap = new Map<string, string>();
  const numCounters = new Map<string, number>();

  let currentPage = 1;
  const pageLinesMap = new Map<number, ExtractedLine[]>();
  const pageImagesMap = new Map<number, string[]>();

  const registerMediaByRelId = async (relId: string, pageNum: number): Promise<string | null> => {
    const target = relMap.get(relId);
    if (!target) return null;
    const normalizedTarget = target.startsWith('/')
      ? target.slice(1)
      : target.startsWith('word/')
      ? target
      : `word/${target.replace(/^\.\//, '')}`;

    if (extractedMediaMap.has(normalizedTarget)) {
      return extractedMediaMap.get(normalizedTarget)!;
    }

    const mediaFile = zip.file(normalizedTarget);
    if (!mediaFile) return null;

    const mediaBuf = await mediaFile.async('nodebuffer');
    const mimeType = guessMimeType(normalizedTarget);
    const isAudio = mimeType.startsWith('audio/');
    const tempId = `${isAudio ? 'aud' : 'img'}_${crypto.randomUUID().slice(0, 8)}`;

    assets.push({
      tempId,
      assetType: isAudio ? 'audio' : 'image',
      filename: path.basename(normalizedTarget),
      mimeType,
      buffer: mediaBuf,
      pageNumber: pageNum,
    });
    extractedMediaMap.set(normalizedTarget, tempId);
    return tempId;
  };

  for (const child of bodyChildren) {
    if ('w:p' in child) {
      const pChildren = getChildren(child, 'w:p');
      const parsed = extractParagraphTextAndRefs(pChildren, styleHeadings, numCounters);
      if (parsed.hasPageBreak) {
        currentPage++;
      }

      if (parsed.text) {
        // Handle multi-line breaks inside a single DOCX paragraph
        const subLines = parsed.text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
        for (const sub of subLines) {
          blocks.push({
            type: parsed.headingLevel ? 'heading' : 'paragraph',
            pageNumber: currentPage,
            text: sub,
            headingLevel: parsed.headingLevel,
            isBold: parsed.isBold,
          });
          const list = pageLinesMap.get(currentPage) ?? [];
          list.push({
            text: sub,
            pageNumber: currentPage,
            x: 0,
            y: list.length * 16,
            width: 500,
            height: 14,
            fontSize: parsed.headingLevel ? 14 : 11,
            isBold: parsed.isBold,
            cells: [{ x: 0, text: sub }],
          });
          pageLinesMap.set(currentPage, list);
        }
      }

      for (const relId of parsed.embedRelIds) {
        const tempId = await registerMediaByRelId(relId, currentPage);
        if (tempId) {
          blocks.push({
            type: 'image',
            pageNumber: currentPage,
            text: `[Embedded media from section ${currentPage}]`,
            assetTempId: tempId,
          });
          const imgList = pageImagesMap.get(currentPage) ?? [];
          imgList.push(tempId);
          pageImagesMap.set(currentPage, imgList);
        }
      }
    } else if ('w:tbl' in child) {
      const tblChildren = getChildren(child, 'w:tbl');
      const tableRows: string[][] = [];

      for (const rowNode of tblChildren) {
        if (!('w:tr' in rowNode)) continue;
        const trChildren = getChildren(rowNode, 'w:tr');
        const rowCells: string[] = [];

        for (const cellNode of trChildren) {
          if (!('w:tc' in cellNode)) continue;
          const tcChildren = getChildren(cellNode, 'w:tc');
          const cellParagraphs: string[] = [];
          for (const tcChild of tcChildren) {
            if ('w:p' in tcChild) {
              const pRes = extractParagraphTextAndRefs(
                getChildren(tcChild, 'w:p'),
                styleHeadings,
                numCounters
              );
              if (pRes.text) cellParagraphs.push(pRes.text);
              for (const relId of pRes.embedRelIds) {
                const tempId = await registerMediaByRelId(relId, currentPage);
                if (tempId) {
                  blocks.push({
                    type: 'image',
                    pageNumber: currentPage,
                    text: `[Embedded table media]`,
                    assetTempId: tempId,
                  });
                }
              }
            }
          }
          rowCells.push(cellParagraphs.join(' ').trim());
        }
        if (rowCells.some((c) => c.length > 0)) {
          tableRows.push(rowCells);
        }
      }

      if (tableRows.length > 0) {
        blocks.push({
          type: 'table',
          pageNumber: currentPage,
          text: tableRows.map((r) => r.join(' | ')).join('\n'),
          tableRows,
        });
      }
    }
  }

  const pages: ExtractedPage[] = [];
  for (let p = 1; p <= currentPage; p++) {
    const lines = pageLinesMap.get(p) ?? [];
    pages.push({
      pageNumber: p,
      width: 595,
      height: 842,
      lines,
      rawText: lines.map((l) => l.text).join('\n'),
      imageTempIds: pageImagesMap.get(p) ?? [],
      ocrApplied: false,
    });
  }

  const firstHeading = blocks.find(
    (b) => b.type !== 'image' && b.text.length > 3 && b.text.length < 120
  );

  return {
    format: 'docx',
    originalFilename,
    titleGuess: firstHeading ? firstHeading.text : null,
    pageCount: currentPage,
    pages,
    blocks,
    assets,
    ocrUsed: false,
    ocrStatus: null,
  };
}
