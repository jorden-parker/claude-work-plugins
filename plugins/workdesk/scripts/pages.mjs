import { homedir } from 'node:os'

import { NOTHING_TO_RECORD, allKinds } from './documents.mjs'

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const MAX_LIST_DEPTH = 4
const SPACES_PER_LIST_DEPTH = 2

const CODE_FENCE_PATTERN = /^(```|~~~)/
const HEADING_PATTERN = /^(#{3,6})\s+(.*)$/
const LIST_ITEM_PATTERN = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/
const LIST_CONTINUATION_PATTERN = /^\s+\S/
const TASK_PATTERN = /^\[([ xX])\]\s+(.*)$/
const TABLE_ROW_PATTERN = /^\s*\|.*\|\s*$/
const TABLE_DIVIDER_PATTERN = /^\s*\|[\s:|-]+\|\s*$/
const QUOTE_PATTERN = /^>\s?(.*)$/
const CODE_SPAN_PATTERN = /(`[^`\n]+`)/
const BOLD_PATTERN = /\*\*([^*]+)\*\*/g
const LINK_PATTERN = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g
const BARE_URL_PATTERN = /(^|[\s(])(https?:\/\/[^\s<]+?)(?=[.,;:!?)]*(?:\s|$))/g
const DOCUMENT_ID_PATTERN = /^(\d{4}-\d{2}-\d{2})-(\d{2})(\d{2})\d{2}/

export const escapeHtml = text => String(text).replace(/[&<>"']/g, character => HTML_ESCAPES[character])

const renderLink = (url, text) => `<a href="${url}" rel="noreferrer">${text}</a>`

const renderInline = text =>
  text
    .split(CODE_SPAN_PATTERN)
    .map(part =>
      CODE_SPAN_PATTERN.test(part)
        ? `<code>${escapeHtml(part.slice(1, -1))}</code>`
        : escapeHtml(part)
            .replace(BOLD_PATTERN, '<strong>$1</strong>')
            .replace(LINK_PATTERN, (_, linkText, url) => renderLink(url, linkText))
            .replace(BARE_URL_PATTERN, (_, before, url) => `${before}${renderLink(url, url)}`),
    )
    .join('')

const renderListMarker = (marker, task) => {
  if (task !== undefined) {
    return `<input type="checkbox" disabled aria-label="${task.isDone ? 'Done' : 'Not done'}"${task.isDone ? ' checked' : ''}>`
  }

  return /\d/.test(marker)
    ? `<span class="marker">${escapeHtml(marker)}</span>`
    : '<span class="marker bullet" aria-hidden="true"></span>'
}

const renderList = listLines => {
  const items = []

  for (const line of listLines) {
    const [, indent, marker, text] = LIST_ITEM_PATTERN.exec(line) ?? []

    if (marker === undefined) {
      items.at(-1).text += ` ${line.trim()}`
    } else {
      const [, doneMark, taskText] = TASK_PATTERN.exec(text) ?? []

      items.push({
        depth: Math.min(Math.floor(indent.length / SPACES_PER_LIST_DEPTH), MAX_LIST_DEPTH),
        marker,
        task: doneMark === undefined ? undefined : { isDone: doneMark !== ' ' },
        text: taskText ?? text,
      })
    }
  }

  return `<ul class="list">${items
    .map(
      item =>
        `<li class="depth-${item.depth}">${renderListMarker(item.marker, item.task)}<span>${renderInline(item.text)}</span></li>`,
    )
    .join('')}</ul>`
}

const renderTable = rowLines => {
  const [headerCells = [], ...bodyRows] = rowLines
    .filter(line => !TABLE_DIVIDER_PATTERN.test(line))
    .map(line => line.trim().slice(1, -1).split('|').map(cell => renderInline(cell.trim())))
  const renderRow = (cells, cellTag) =>
    `<tr>${cells.map(cell => `<${cellTag}>${cell}</${cellTag}>`).join('')}</tr>`

  return `<div class="table-scroll"><table><thead>${renderRow(headerCells, 'th')}</thead><tbody>${bodyRows
    .map(row => renderRow(row, 'td'))
    .join('')}</tbody></table></div>`
}

const startsBlock = line =>
  [CODE_FENCE_PATTERN, HEADING_PATTERN, LIST_ITEM_PATTERN, TABLE_ROW_PATTERN, QUOTE_PATTERN].some(pattern =>
    pattern.test(line),
  )

export const renderMarkdown = markdown => {
  const lines = markdown.split('\n')
  const blocks = []
  let position = 0

  const takeLinesWhile = isIncluded => {
    const taken = []

    while (position < lines.length && isIncluded(lines[position])) {
      taken.push(lines[position])
      position += 1
    }

    return taken
  }

  while (position < lines.length) {
    const line = lines[position]
    const [, headingMarks, headingText] = HEADING_PATTERN.exec(line) ?? []

    if (line.trim() === '') {
      position += 1
    } else if (CODE_FENCE_PATTERN.test(line)) {
      position += 1
      const codeLines = takeLinesWhile(codeLine => !CODE_FENCE_PATTERN.test(codeLine))
      position += 1
      blocks.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}\n</code></pre>`)
    } else if (headingMarks !== undefined) {
      const headingLevel = Math.min(headingMarks.length, 4)
      position += 1
      blocks.push(`<h${headingLevel}>${renderInline(headingText)}</h${headingLevel}>`)
    } else if (LIST_ITEM_PATTERN.test(line)) {
      blocks.push(
        renderList(
          takeLinesWhile(listLine => LIST_ITEM_PATTERN.test(listLine) || LIST_CONTINUATION_PATTERN.test(listLine)),
        ),
      )
    } else if (TABLE_ROW_PATTERN.test(line)) {
      blocks.push(renderTable(takeLinesWhile(rowLine => TABLE_ROW_PATTERN.test(rowLine))))
    } else if (QUOTE_PATTERN.test(line)) {
      const quotedLines = takeLinesWhile(quoteLine => QUOTE_PATTERN.test(quoteLine))
      blocks.push(
        `<blockquote><p>${renderInline(quotedLines.map(quoteLine => QUOTE_PATTERN.exec(quoteLine)[1]).join(' '))}</p></blockquote>`,
      )
    } else {
      position += 1
      const moreLines = takeLinesWhile(nextLine => nextLine.trim() !== '' && !startsBlock(nextLine))
      blocks.push(`<p>${renderInline([line, ...moreLines].join(' '))}</p>`)
    }
  }

  return blocks.join('\n')
}

const describeSavedAt = documentId => {
  const [, day, hour, minute] = DOCUMENT_ID_PATTERN.exec(documentId) ?? []

  return day === undefined ? { day: undefined, time: '' } : { day, time: `${hour}:${minute}` }
}

const dayOf = moment =>
  [moment.getFullYear(), moment.getMonth() + 1, moment.getDate()]
    .map(part => String(part).padStart(2, '0'))
    .join('-')

const describeDay = (day, now) => {
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)

  if (day === undefined) {
    return 'No date'
  }
  if (day === dayOf(now)) {
    return 'Today'
  }
  if (day === dayOf(yesterday)) {
    return 'Yesterday'
  }

  return new Date(`${day}T00:00:00`).toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

const indexHref = ({ kind, project }) => {
  const query = new URLSearchParams({
    ...(kind === undefined ? {} : { kind }),
    ...(project === undefined ? {} : { project }),
  }).toString()

  return query === '' ? '/' : `/?${escapeHtml(query)}`
}

const documentHref = ({ kind, project, id }) => `/doc/${kind}/${escapeHtml(project)}/${escapeHtml(id)}`

const TONES = ['amber', 'blue', 'violet', 'red']

const renderKindTag = ({ tone }, label) =>
  `<span class="kind${TONES.includes(tone) ? ` tone-${tone}` : ''}">${escapeHtml(label)}</span>`

const renderCopyButton = (textToCopy, label = 'Copy', spokenLabel = label) =>
  `<button type="button" class="copy" data-copy="${escapeHtml(textToCopy)}" aria-label="${escapeHtml(spokenLabel)}">${escapeHtml(label)}</button>`

const shortenHomeDir = path => (path.startsWith(`${homedir()}/`) ? `~${path.slice(homedir().length)}` : path)

const renderPage = ({ title, breadcrumb = [], content }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · Workdesk</title>
<link rel="icon" href="/assets/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/assets/app.css">
<script src="/assets/app.js" defer></script>
</head>
<body>
<a class="skip-link" href="#content">Skip to content</a>
<header class="masthead">
<nav class="breadcrumb" aria-label="Breadcrumb">
<a class="wordmark" href="/">Workdesk</a>${breadcrumb
  .map(({ href, label }) => `<span class="breadcrumb-divider" aria-hidden="true">/</span><a href="${href}">${escapeHtml(label)}</a>`)
  .join('')}
</nav>
</header>
<main id="content">
${content}
</main>
<p id="copy-status" class="visually-hidden" role="status"></p>
</body>
</html>
`

const renderFilterGroup = (heading, links) => `<section class="filter-group">
<h2>${heading}</h2>
<ul>${links
  .map(
    ({ href, label, count, isCurrent }) =>
      `<li><a href="${href}"${isCurrent ? ' aria-current="true"' : ''}><span>${label}</span><span class="count">${count}</span></a></li>`,
  )
  .join('')}</ul>
</section>`

const renderDocumentRow = (document, kinds) => {
  const branch = document.fields.branch

  return `<li><a class="row" href="${documentHref(document)}"><span class="row-time">${describeSavedAt(document.id).time}</span><span class="row-title">${escapeHtml(document.title)}</span>${renderKindTag(kinds[document.kind], kinds[document.kind].label)}<span class="row-project">${escapeHtml(document.project)}</span>${
    branch === undefined || branch === 'none' ? '' : `<span class="row-branch">${escapeHtml(branch)}</span>`
  }</a></li>`
}

const renderDays = (documents, now, kinds) => {
  const days = [...new Set(documents.map(document => describeSavedAt(document.id).day))]

  return days
    .map(
      day => `<section class="day">
<h2>${describeDay(day, now)}</h2>
<ul class="rows">${documents
        .filter(document => describeSavedAt(document.id).day === day)
        .map(document => renderDocumentRow(document, kinds))
        .join('')}</ul>
</section>`,
    )
    .join('\n')
}

const renderEmptyState = ({ kind, project }, kinds) => {
  const what = kind === undefined ? 'Nothing is' : `No ${escapeHtml(kinds[kind].pluralLabel.toLowerCase())} are`
  const where = project === undefined ? '' : ` for ${escapeHtml(project)}`
  const kindsWithCommand = Object.keys(kinds).filter(
    listedKind => (kind === undefined || listedKind === kind) && kinds[listedKind].command !== undefined,
  )

  return `<div class="empty">
<p>${what} saved${where} yet.</p>${
    kindsWithCommand.length === 0
      ? ''
      : `
<p>In Claude Code, inside the project:</p>
<ul class="list">${kindsWithCommand
          .map(
            listedKind =>
              `<li class="depth-0"><span class="marker bullet" aria-hidden="true"></span><span><code>${escapeHtml(kinds[listedKind].command)}</code> ${escapeHtml(kinds[listedKind].commandPurpose ?? '')}</span></li>`,
          )
          .join('')}</ul>`
  }
</div>`
}

const describeSelection = ({ kind, project }, kinds) => {
  const what = kind === undefined ? 'Everything' : kinds[kind].pluralLabel

  return project === undefined ? (kind === undefined ? 'Everything saved' : what) : `${what} in ${project}`
}

export const renderIndexPage = (allDocuments, selection, now = new Date()) => {
  const { kind, project } = selection
  const kinds = allKinds()
  const isOfKind = document => kind === undefined || document.kind === kind
  const isOfProject = document => project === undefined || document.project === project
  const ofProject = allDocuments.filter(isOfProject)
  const ofKind = allDocuments.filter(isOfKind)
  const shown = ofProject.filter(isOfKind)
  const projects = [...new Set(allDocuments.map(document => document.project))].sort()

  return renderPage({
    title: describeSelection(selection, kinds),
    content: `<div class="browse">
<nav class="filters" aria-label="Filters">
${renderFilterGroup('Kind', [
  { href: indexHref({ project }), label: 'All kinds', count: ofProject.length, isCurrent: kind === undefined },
  ...Object.keys(kinds).map(listedKind => ({
    href: indexHref({ kind: listedKind, project }),
    label: renderKindTag(kinds[listedKind], kinds[listedKind].pluralLabel),
    count: ofProject.filter(document => document.kind === listedKind).length,
    isCurrent: kind === listedKind,
  })),
])}
${renderFilterGroup('Project', [
  { href: indexHref({ kind }), label: 'All projects', count: ofKind.length, isCurrent: project === undefined },
  ...projects.map(listedProject => ({
    href: indexHref({ kind, project: listedProject }),
    label: escapeHtml(listedProject),
    count: ofKind.filter(document => document.project === listedProject).length,
    isCurrent: project === listedProject,
  })),
])}
</nav>
<div class="documents">
<h1>${escapeHtml(describeSelection(selection, kinds))} <span class="count">${shown.length}</span></h1>
${shown.length === 0 ? renderEmptyState(selection, kinds) : renderDays(shown, now, kinds)}
</div>
</div>`,
  })
}

const copyTextOf = (section, sectionLayout) =>
  sectionLayout?.isPlainList
    ? section.body
        .split('\n')
        .filter(line => line.trim() !== '')
        .map(line => {
          const itemText = LIST_ITEM_PATTERN.exec(line)?.[3] ?? line.trim()

          return TASK_PATTERN.exec(itemText)?.[2] ?? itemText
        })
        .join('\n')
    : section.body

const renderSection = (section, sectionLayout, anchor) => {
  const isNothingRecorded = section.body === NOTHING_TO_RECORD

  return `<section class="section${isNothingRecorded ? ' is-unset' : ''}" aria-labelledby="${anchor}">
<div class="section-head"><h2 id="${anchor}">${escapeHtml(section.name)}</h2>${
    isNothingRecorded ? '' : renderCopyButton(copyTextOf(section, sectionLayout), 'Copy', `Copy ${section.name}`)
  }</div>
<div class="prose">${isNothingRecorded ? `<p>${NOTHING_TO_RECORD}</p>` : renderMarkdown(section.body)}</div>
</section>`
}

const renderMetaEntry = (term, value, isCode = false) =>
  value === undefined || value === '' || value === 'none'
    ? ''
    : `<div><dt>${term}</dt><dd>${isCode ? `<code>${escapeHtml(value)}</code>` : escapeHtml(value)}</dd></div>`

export const renderDocumentPage = document => {
  const { kind, project, title, fields, sections } = document
  const {
    pluralLabel,
    titleLabel = 'title',
    attributesLabel = 'Fields',
    notice,
    sections: sectionLayouts,
  } = allKinds()[kind]
  const layoutOf = sectionName => sectionLayouts?.find(sectionLayout => sectionLayout.name === sectionName)
  const savedAt = describeSavedAt(document.id)
  const wholeDocument = [`# ${title}`, ...sections.map(section => `## ${section.name}\n\n${section.body}`)].join('\n\n')
  const renderedSections = sections.map((section, position) => ({
    isAttribute: layoutOf(section.name)?.isAttribute === true,
    html: renderSection(section, layoutOf(section.name), `section-${position + 1}`),
  }))
  const attributes = renderedSections.filter(section => section.isAttribute)
  const body = renderedSections.filter(section => !section.isAttribute)

  return renderPage({
    title,
    breadcrumb: [
      { href: indexHref({ kind }), label: pluralLabel },
      { href: indexHref({ kind, project }), label: project },
    ],
    content: `<article class="document${attributes.length > 0 ? ' has-attributes' : ''}">
<header class="document-head">
<div class="title-row"><h1>${escapeHtml(title)}</h1><div class="title-actions">${renderCopyButton(title, `Copy ${titleLabel}`)}${renderCopyButton(wholeDocument, 'Copy all', 'Copy all sections as markdown')}</div></div>
${notice === undefined ? '' : `<p class="draft-note">${escapeHtml(notice)}</p>`}
<dl class="meta">
${renderMetaEntry('Saved', savedAt.day === undefined ? fields.created : `${savedAt.day} ${savedAt.time}`)}
${renderMetaEntry('Branch', fields.branch, true)}
${renderMetaEntry('Commit', fields.commit, true)}
<div class="meta-file"><dt>File</dt><dd><span class="file-path">${escapeHtml(shortenHomeDir(document.path))}</span>${renderCopyButton(document.path, 'Copy path', 'Copy file path')}</dd></div>
</dl>
</header>
<div class="document-body">
<div class="sections">
${body.map(section => section.html).join('\n')}
</div>
${attributes.length > 0 ? `<aside class="attributes" aria-label="${escapeHtml(attributesLabel)}">\n${attributes.map(section => section.html).join('\n')}\n</aside>` : ''}
</div>
</article>`,
  })
}

export const renderNotFoundPage = () =>
  renderPage({
    title: 'Not found',
    content: `<div class="empty">
<h1>Nothing is saved at this address</h1>
<p>The document may have been moved or deleted. <a href="/">See everything saved</a>.</p>
</div>`,
  })
