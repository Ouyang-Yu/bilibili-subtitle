// ==UserScript==
// @name         B站一键复制字幕（文章形式）
// @namespace    https://github.com/Ouyang-Yu/bilibili-subtitle
// @version      1.0.0
// @description  在B站视频点赞栏添加「复制字幕」按钮，点击时实时拉取字幕并整理为带标题和链接的文章形式复制到剪贴板（默认优先中文，彻底避免后台打开或延迟点击导致的字幕过期问题）
// @author       Ouyang-Yu
// @match        https://www.bilibili.com/video/*
// @match        https://www.bilibili.com/list/*
// @icon         https://www.bilibili.com/favicon.ico
// @grant        GM_setClipboard
// @run-at       document-idle
// @license      MIT
// ==/UserScript==

(function () {
  'use strict'

  const BTN_WRAP_ID = 'bili-copy-subtitle-wrap'
  const BTN_ID = 'bili-copy-subtitle-btn'
  const LABEL_ID = 'bili-copy-subtitle-label'
  const STYLE_ID = 'bili-copy-subtitle-style'

  const ICON_SVG = `
    <svg class="bili-copy-sub-icon" viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <rect x="3" y="4" width="18" height="16" rx="2.5"></rect>
      <path d="M7 9.5h10"></path>
      <path d="M7 13.5h10"></path>
      <path d="M7 17h6"></path>
    </svg>
  `

  let isBusy = false
  let resetTimer = null

  function injectStyle () {
    if (document.getElementById(STYLE_ID)) return
    const style = document.createElement('style')
    style.id = STYLE_ID
    style.textContent = `
      #${BTN_WRAP_ID} {
        display: inline-flex;
        align-items: center;
      }
      #${BTN_ID} {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        cursor: pointer;
        user-select: none;
        color: var(--text2, #61666d);
        font-size: 13px;
        line-height: 1;
        transition: color 0.2s ease, opacity 0.2s ease;
        background: transparent;
        border: none;
        padding: 0;
        outline: none;
      }
      #${BTN_ID}:hover {
        color: var(--brand_blue, #00aeec);
      }
      #${BTN_ID}.is-loading {
        opacity: 0.7;
        cursor: wait;
      }
      #${BTN_ID}.is-success {
        color: var(--brand_blue, #00aeec);
      }
      #${BTN_ID}.is-error {
        color: #f25d8e;
      }
      #${BTN_ID} .bili-copy-sub-icon {
        width: 26px;
        height: 26px;
        flex-shrink: 0;
      }
    `
    document.head.appendChild(style)
  }

  function setButtonState (text, stateClass) {
    const btn = document.getElementById(BTN_ID)
    const label = document.getElementById(LABEL_ID)
    if (!btn || !label) return

    btn.classList.remove('is-loading', 'is-success', 'is-error')
    if (stateClass) btn.classList.add(stateClass)
    label.textContent = text

    if (resetTimer) {
      clearTimeout(resetTimer)
      resetTimer = null
    }
    if (stateClass === 'is-success' || stateClass === 'is-error') {
      resetTimer = setTimeout(() => {
        btn.classList.remove('is-loading', 'is-success', 'is-error')
        label.textContent = '复制字幕'
      }, 2400)
    }
  }

  function getCurrentVideoId () {
    const searchParams = new URLSearchParams(location.search)
    const bvidFromQuery = searchParams.get('bvid')
    const p = searchParams.get('p') || '1'

    if (bvidFromQuery) {
      return { id: bvidFromQuery, p }
    }

    const path = location.pathname.replace(/\/+$/, '')
    const parts = path.split('/')
    const last = parts[parts.length - 1] || ''
    return { id: last, p }
  }

  function normalizeUrl (url) {
    if (!url) return ''
    if (url.startsWith('//')) return `https:${url}`
    if (url.startsWith('http://')) return url.replace('http://', 'https://')
    return url
  }

  function pickPreferredSubtitle (subtitles) {
    if (!Array.isArray(subtitles) || subtitles.length === 0) return null

    const priorities = [
      (s) => s.lan === 'zh-CN' || s.lan === 'zh-Hans',
      (s) => s.lan === 'ai-zh',
      (s) => typeof s.lan === 'string' && s.lan.toLowerCase().startsWith('zh'),
      (s) => typeof s.lan === 'string' && s.lan.toLowerCase().includes('zh'),
      (s) => typeof s.lan_doc === 'string' && s.lan_doc.includes('中文')
    ]

    for (const match of priorities) {
      const found = subtitles.find(match)
      if (found) return found
    }
    return subtitles[0]
  }

  function isChineseChar (ch) {
    return /[\u4e00-\u9fff]/.test(ch)
  }

  function hasEndingPunctuation (str) {
    return /[，。！？、；：,.!?;:…—]$/.test(str)
  }

  function hasSentenceEndPunctuation (str) {
    return /[。！？.!?…]$/.test(str)
  }

  function formatSubtitlesAsArticle (items, meta) {
    const paragraphs = []
    let buffer = ''
    let prevTo = null

    for (const item of items) {
      const text = String(item.content || '').replace(/\s+/g, ' ').trim()
      if (!text) continue

      const gap = prevTo != null && typeof item.from === 'number' ? item.from - prevTo : 0
      const shouldBreakByPause = gap >= 2.5 && buffer.length >= 80
      const shouldBreakByLength =
        (buffer.length >= 260 && hasSentenceEndPunctuation(buffer)) ||
        buffer.length >= 360

      if (buffer && (shouldBreakByPause || shouldBreakByLength)) {
        paragraphs.push(hasSentenceEndPunctuation(buffer) ? buffer : `${buffer}。`)
        buffer = ''
      }

      if (!buffer) {
        buffer = text
      } else if (hasEndingPunctuation(buffer)) {
        const lastChar = buffer[buffer.length - 1]
        const firstChar = text[0]
        const needSpace = /[A-Za-z0-9]/.test(firstChar) && !isChineseChar(lastChar)
        buffer += needSpace ? ` ${text}` : text
      } else {
        const lastChar = buffer[buffer.length - 1]
        const firstChar = text[0]
        if (isChineseChar(lastChar) || isChineseChar(firstChar)) {
          buffer += `，${text}`
        } else {
          buffer += ` ${text}`
        }
      }

      if (typeof item.to === 'number') {
        prevTo = item.to
      }
    }

    if (buffer) {
      paragraphs.push(hasSentenceEndPunctuation(buffer) ? buffer : `${buffer}。`)
    }

    const headerLines = [`# ${meta.fullTitle}`, `链接：${meta.url}`]
    return `${headerLines.join('\n')}\n\n${paragraphs.join('\n\n')}`
  }

  async function copyToClipboard (text) {
    if (typeof GM_setClipboard === 'function') {
      GM_setClipboard(text, 'text')
      return
    }
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text)
      return
    }
    const textarea = document.createElement('textarea')
    textarea.value = text
    textarea.style.position = 'fixed'
    textarea.style.opacity = '0'
    document.body.appendChild(textarea)
    textarea.select()
    document.execCommand('copy')
    document.body.removeChild(textarea)
  }

  async function fetchSubtitleArticle () {
    const { id, p } = getCurrentVideoId()
    if (!id) {
      throw new Error('未识别到视频 ID')
    }

    const isAv = id.toLowerCase().startsWith('av')
    const viewUrl = isAv
      ? `https://api.bilibili.com/x/web-interface/view?aid=${parseInt(id.slice(2), 10)}`
      : `https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(id)}`

    const viewJson = await fetch(viewUrl, { credentials: 'include' }).then((r) => r.json())
    if (viewJson.code !== 0 || !viewJson.data) {
      throw new Error(viewJson.message || '获取视频信息失败')
    }

    const videoData = viewJson.data
    const aid = videoData.aid
    const bvid = videoData.bvid || id
    const pages = Array.isArray(videoData.pages) ? videoData.pages : []
    const pageObj = pages.find((item) => String(item.page) === String(p)) || pages[0]
    const cid = pageObj ? pageObj.cid : videoData.cid

    if (!aid || !cid) {
      throw new Error('未找到视频 cid')
    }

    const playerUrl = `https://api.bilibili.com/x/player/wbi/v2?aid=${aid}&cid=${cid}`
    const playerJson = await fetch(playerUrl, { credentials: 'include' }).then((r) => r.json())
    if (playerJson.code !== 0 || !playerJson.data) {
      throw new Error(playerJson.message || '获取字幕列表失败')
    }

    const rawSubtitles = playerJson.data?.subtitle?.subtitles || []
    const validSubtitles = rawSubtitles.filter((item) => item && item.subtitle_url)

    if (validSubtitles.length === 0) {
      if (playerJson.data?.need_login_subtitle) {
        throw new Error('需登录B站')
      }
      throw new Error('无字幕')
    }

    const targetSub = pickPreferredSubtitle(validSubtitles)
    const subUrl = normalizeUrl(targetSub.subtitle_url)
    const subRes = await fetch(subUrl)
    if (!subRes.ok) {
      throw new Error(`字幕拉取失败(${subRes.status})`)
    }

    const subJson = await subRes.json()
    if (!subJson || !Array.isArray(subJson.body) || subJson.body.length === 0) {
      throw new Error('字幕内容为空')
    }

    const baseTitle = videoData.title || document.title.replace(/_哔哩哔哩_bilibili$/, '')
    const partTitle = pages.length > 1 && pageObj?.part && pageObj.part !== baseTitle
      ? ` - P${p} ${pageObj.part}`
      : ''
    const canonicalUrl = `https://www.bilibili.com/video/${bvid}${String(p) !== '1' ? `?p=${p}` : ''}`

    return formatSubtitlesAsArticle(subJson.body, {
      fullTitle: `${baseTitle}${partTitle}`,
      url: canonicalUrl
    })
  }

  async function handleCopyClick () {
    if (isBusy) return
    isBusy = true
    setButtonState('获取中...', 'is-loading')
    try {
      const article = await fetchSubtitleArticle()
      await copyToClipboard(article)
      setButtonState('已复制 ✓', 'is-success')
    } catch (err) {
      console.error('[B站一键复制字幕]', err)
      const msg = err instanceof Error ? err.message : '获取失败'
      setButtonState(msg.length <= 8 ? msg : '获取失败', 'is-error')
    } finally {
      isBusy = false
    }
  }

  function findToolbarContainer () {
    return (
      document.querySelector('#arc_toolbar_report .video-toolbar-left-main') ||
      document.querySelector('#arc_toolbar_report .video-toolbar-left') ||
      document.querySelector('.video-toolbar-left-main') ||
      document.querySelector('.video-toolbar-left')
    )
  }

  function mountButton () {
    if (document.getElementById(BTN_WRAP_ID)) return
    const container = findToolbarContainer()
    if (!container) return

    injectStyle()

    const wrap = document.createElement('div')
    wrap.id = BTN_WRAP_ID
    wrap.className = 'toolbar-left-item-wrap'

    const btn = document.createElement('button')
    btn.id = BTN_ID
    btn.type = 'button'
    btn.className = 'video-toolbar-left-item'
    btn.title = '实时拉取视频自带字幕并整理为文章形式复制（默认优先中文）'
    btn.innerHTML = `${ICON_SVG}<span id="${LABEL_ID}" class="info-text">复制字幕</span>`
    btn.addEventListener('click', handleCopyClick)

    wrap.appendChild(btn)
    container.appendChild(wrap)
  }

  // 初始尝试挂载 + 监听 B 站 SPA 切换与 DOM 重绘
  mountButton()
  const observer = new MutationObserver(() => {
    if (!document.getElementById(BTN_WRAP_ID)) {
      mountButton()
    }
  })
  observer.observe(document.body, { childList: true, subtree: true })
})()
