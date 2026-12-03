import { decodeXmlEntities, sanitizeText } from './utils.js';

/**
 * Lightweight, DOMParser-free XMP / RDF / Dublin Core / Office XML metadata extractor.
 * Works identically in MV3 Service Workers, browser UI, and Node.js.
 */
const IGNORED_TAGS = new Set([
  'x:xmpmeta',
  'rdf:rdf',
  'rdf:description',
  'rdf:seq',
  'rdf:bag',
  'rdf:alt',
  'rdf:li',
  'cp:coreproperties',
  'properties',
  'office:document-meta',
  'office:meta',
]);

const IGNORED_ATTRS = new Set([
  'xmlns',
  'rdf:about',
  'rdf:parseType',
  'xml:lang',
]);

function shouldIgnoreAttr(name) {
  if (!name) return true;
  if (IGNORED_ATTRS.has(name)) return true;
  if (name.startsWith('xmlns:') || name.startsWith('xsi:')) return true;
  return false;
}

function parseAttributes(attrString) {
  const attrs = {};
  const attrRegex = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match;
  while ((match = attrRegex.exec(attrString)) !== null) {
    const name = match[1];
    const value = decodeXmlEntities(match[2] ?? match[3] ?? '').trim();
    if (!shouldIgnoreAttr(name) && value) {
      attrs[name] = sanitizeText(value);
    }
  }
  return attrs;
}

function addField(target, key, value) {
  const cleanVal = sanitizeText(value);
  if (!cleanVal) return;
  if (Object.prototype.hasOwnProperty.call(target, key)) {
    if (Array.isArray(target[key])) {
      if (!target[key].includes(cleanVal)) target[key].push(cleanVal);
    } else if (target[key] !== cleanVal) {
      target[key] = [target[key], cleanVal];
    }
  } else {
    target[key] = cleanVal;
  }
}

/**
 * Parses an XMP or generic metadata XML string into a flat key -> value/array map.
 */
export function parseXmpXml(xmlText) {
  const fields = {};
  if (!xmlText || typeof xmlText !== 'string') return fields;

  // 1. Extract attributes from <rdf:Description ...> or other metadata elements
  const openTagRegex = /<([A-Za-z_][\w:.-]*)(\s+[^<>]*?)?\s*\/?>/g;
  let m;
  while ((m = openTagRegex.exec(xmlText)) !== null) {
    const tagName = m[1];
    const attrStr = m[2];
    if (!attrStr) continue;
    const attrs = parseAttributes(attrStr);
    for (const [k, v] of Object.entries(attrs)) {
      addField(fields, k, v);
    }
  }

  // 2. Extract simple element values like <dc:creator><rdf:Seq><rdf:li>Alice</rdf:li></rdf:Seq></dc:creator>
  //    or <xmp:CreatorTool>Adobe Photoshop</xmp:CreatorTool>
  const containerTagsRegex =
    /<([A-Za-z_][\w:.-]*)(?:\s+[^<>]*)?>([\s\S]*?)<\/\1>/g;

  const extractLeafElements = (xmlChunk, depth = 0) => {
    if (depth > 6) return;
    let match;
    const localRegex = new RegExp(containerTagsRegex.source, 'g');
    while ((match = localRegex.exec(xmlChunk)) !== null) {
      const tag = match[1];
      const lowerTag = tag.toLowerCase();
      const inner = match[2];

      if (IGNORED_TAGS.has(lowerTag)) {
        extractLeafElements(inner, depth + 1);
        continue;
      }

      // Check if it contains <rdf:li> items
      const liMatches = [...inner.matchAll(/<rdf:li(?:\s+[^<>]*)?>([^<]+)<\/rdf:li>/gi)];
      if (liMatches.length > 0) {
        for (const li of liMatches) {
          addField(fields, tag, decodeXmlEntities(li[1]));
        }
        continue;
      }

      // Check if inner contains nested tags
      if (/<[A-Za-z_][\w:.-]*/.test(inner)) {
        extractLeafElements(inner, depth + 1);
      } else {
        const textVal = decodeXmlEntities(inner.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')).trim();
        if (textVal) {
          addField(fields, tag, textVal);
        }
      }
    }
  };

  extractLeafElements(xmlText, 0);
  return fields;
}

/**
 * Extracts <property name="...">value</property> entries from OOXML docProps/custom.xml
 */
export function parseOfficeCustomXml(xmlText) {
  const custom = {};
  if (!xmlText) return custom;
  const propRegex = /<property\b([^>]*)>([\s\S]*?)<\/property>/gi;
  let m;
  while ((m = propRegex.exec(xmlText)) !== null) {
    const attrs = parseAttributes(m[1]);
    const name = attrs.name || attrs.pid || 'CustomProperty';
    const valMatch = m[2].match(/<vt:[^>]+>([\s\S]*?)<\/vt:[^>]+>/i);
    if (valMatch) {
      const val = decodeXmlEntities(valMatch[1]).trim();
      if (val) custom[name] = sanitizeText(val);
    }
  }
  return custom;
}

/**
 * Extracts OpenDocument <meta:user-defined meta:name="...">value</meta:user-defined>
 */
export function parseOdfUserDefined(xmlText) {
  const custom = {};
  if (!xmlText) return custom;
  const regex = /<meta:user-defined\b([^>]*)>([\s\S]*?)<\/meta:user-defined>/gi;
  let m;
  while ((m = regex.exec(xmlText)) !== null) {
    const attrs = parseAttributes(m[1]);
    const name = attrs['meta:name'] || 'user-defined';
    const val = decodeXmlEntities(m[2]).trim();
    if (val) custom[name] = sanitizeText(val);
  }
  return custom;
}
