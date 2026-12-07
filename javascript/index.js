/* eslint-disable no-undef */
Promise.resolve().then(async () => {
  /**
   * This is a file generated using `yarn build`.
   * If you want to make changes, please modify `index.tpl.js` and run the command to generate it again.
   */
  const html = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta http-equiv="Cache-Control" content="no-cache, no-store, must-revalidate" />
    <meta http-equiv="Expires" content="0" />
    <meta charset="UTF-8" />
    <link rel="icon" href="/favicon.ico" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Infinite Image Browsing</title>
    <script type="module" crossorigin src="/infinite_image_browsing/fe-static/assets/index-e7aa32fe.js"></script>
    <link rel="stylesheet" href="/infinite_image_browsing/fe-static/assets/index-fc654388.css">
  </head>

  <body>
    <div id="zanllp_dev_gradio_fe">
      It seems to have failed to load. You can try refreshing the page. <br> If that doesn't work, click on <a href="https://github.com/zanllp/sd-webui-infinite-image-browsing/issues/90" target="_blank" >FAQ</a> for help</div>
    </div>
    
  </body>
</html>
`.replace(/\/infinite_image_browsing/g, (window.location.pathname + '/infinite_image_browsing').replace(/\/\//g, '/'))
  let containerSelector = '#infinite_image_browsing_container_wrapper'
  let shouldMaximize = localStorage.getItem('iib://disable_maximize') !== 'true'

  try {
    containerSelector = __iib_root_container__
    shouldMaximize = __iib_should_maximize__
  } catch (e) { /* empty */ }

  const delay = (timeout = 0) => new Promise((resolve) => setTimeout(resolve, timeout))
  const asyncCheck = async (getter, checkSize = 100, timeout = 1000) => {
    let target = getter()
    let num = 0
    while (checkSize * num < timeout && (target === undefined || target === null)) {
      await delay(checkSize)
      target = getter()
      num++
    }
    return target
  }
  
  const getTabIdxById = (id) => {
    const tabList = gradioApp().querySelectorAll('#tabs > .tabitem[id^=tab_]')
    return Array.from(tabList).findIndex((v) => v.id.includes(id))
  }

  const switch2targetTab = (idx) => {
    try {
      gradioApp().querySelector('#tabs').querySelectorAll('button')[idx].click()
    } catch (error) {
      console.error(error)
    }
  }

  const isLobe = () => {
    try {
      return !!gradioApp().querySelector('[alt*="lobehub"]')
    } catch (error) {
      return false
    }
  }

  /**
   * @type {HTMLDivElement}
   */
  const wrap = await asyncCheck(() => gradioApp().querySelector(containerSelector), 500, Infinity)
  wrap.childNodes.forEach((v) => wrap.removeChild(v))
  const iframe = document.createElement('iframe')
  iframe.srcdoc = html
  iframe.style = 'width: 100%;height:100vh'
  wrap.appendChild(iframe)

  if (shouldMaximize) {
    onUiTabChange(() => {
      const el = get_uiCurrentTabContent()
      if (el?.id.includes('infinite-image-browsing')) {
        try {
          const iibTop = gradioApp().querySelector('#iib_top')
          if (!iibTop) {
            throw new Error('element \'#iib_top\' is not found')
          }
          const topRect = iibTop.getBoundingClientRect()
          wrap.style = `
            top:${Math.max(isLobe() ? 32 : 128, topRect.top) - 10}px;
            position: fixed;
            left: 10px;
            right: 10px;
            z-index: 100;
            width: unset;
            bottom: 10px;`
          iframe.style = 'width: 100%;height:100%'
        } catch (error) {
          console.error('Error mounting IIB. Running fallback.', error)
          wrap.style = ''
          iframe.style = 'width: 100%;height:100vh'
        }
      }
    })
  }

  const IIB_container_id = [Date.now(), Math.random()].join()
  window.IIB_container_id = IIB_container_id
  const imgTransferBus = new BroadcastChannel('iib-image-transfer-bus')

  /**
   * Regenerate in txt2img with an edited infotext, without leaving IIB.
   * If "Generate forever" is running, it is paused, the running job is allowed to finish,
   * the regenerate job runs with the edited parameters, the previous txt2img settings
   * are put back and "Generate forever" is resumed.
   */
  let regenerateQueue = Promise.resolve()
  const postRegenStatus = (data, status, detail) => {
    imgTransferBus.postMessage({ event: 'regenerate_status', reqId: data.reqId, status, detail })
  }
  const waitFor = async (check, timeout = 60_000, interval = 200) => {
    const start = Date.now()
    while (!check()) {
      if (Date.now() - start > timeout) {
        throw new Error('timeout')
      }
      await delay(interval)
    }
  }
  const isGenerating = () => {
    const interrupt = gradioApp().querySelector('#txt2img_interrupt')
    return !!interrupt && interrupt.style.display !== 'none' && interrupt.style.display !== ''
  }
  const getForeverTimer = () => {
    try {
      // eslint-disable-next-line no-undef
      return regen_txt2img
    } catch (e) {
      return null
    }
  }
  const pauseForever = () => {
    const timer = getForeverTimer()
    if (timer == null) {
      return false
    }
    clearInterval(timer)
    // eslint-disable-next-line no-undef
    regen_txt2img = null
    return true
  }
  const resumeForever = () => {
    // same loop as "Generate forever" in webui's contextMenus.js, so its "Cancel generate forever" still stops it
    try {
      // eslint-disable-next-line no-undef
      if (regen_txt2img != null || regen_img2img != null) {
        return
      }
      const generate = gradioApp().querySelector('#txt2img_generate')
      const interrupt = gradioApp().querySelector('#txt2img_interrupt')
      // eslint-disable-next-line no-undef
      regen_txt2img = setInterval(() => {
        if (interrupt.style.display == 'none') {
          generate.click()
          interrupt.style.display = 'block'
        }
      }, 500)
    } catch (e) {
      console.error('iib: failed to resume generate forever', e)
    }
  }
  const getTextarea = (id) => gradioApp().querySelector(`#${id} textarea`)
  const setTextbox = (id, value) => {
    const el = getTextarea(id)
    el.value = value
    updateInput(el)
  }
  const getNumber = (id) => gradioApp().querySelector(`#${id} input[type=number]`)?.value ?? null
  const setNumber = (id, value) => {
    const el = gradioApp().querySelector(`#${id} input[type=number]`)
    if (!el) return
    el.value = value
    updateInput(el)
  }
  // click a hidden step button and wait for it to write a new value to iib_hidden_regen_seq
  const runStep = async (btnId, step) => {
    const before = getTextarea('iib_hidden_regen_seq').value
    gradioApp().querySelector(`#${btnId}`).click()
    await waitFor(() => {
      const v = getTextarea('iib_hidden_regen_seq').value
      return v !== before && v.startsWith(step + ':')
    }, 30_000, 100)
  }

  const regenerateTxt2img = async (data) => {
    if (!gradioApp().querySelector('#iib_hidden_regen_paste')) {
      throw new Error('regenerate components are missing, restart the webui')
    }
    const wasForever = pauseForever()
    try {
      if (isGenerating()) {
        postRegenStatus(data, 'waiting')
        await waitFor(() => !isGenerating(), 24 * 3600_000, 500)
        await delay(300)
      }
      postRegenStatus(data, 'generating')
      await runStep('iib_hidden_regen_snapshot', 'snapshot')
      // batch count is not a paste field, so the snapshot does not cover it: keep it here
      const prevBatchCount = getNumber('txt2img_batch_count')
      try {
        // empty the prompt so that the paste is known to be done once it is filled again
        setTextbox('txt2img_prompt', '')
        setTextbox('iib_hidden_regen_info', data.info)
        await delay(100)
        gradioApp().querySelector('#iib_hidden_regen_paste').click()
        await waitFor(() => getTextarea('txt2img_prompt').value !== '', 30_000, 100)
        await delay(500)
        if (data.batchCount) setNumber('txt2img_batch_count', data.batchCount)
        if (data.batchSize) setNumber('txt2img_batch_size', data.batchSize)
        await delay(300)
        gradioApp().querySelector('#txt2img_generate').click()
        await waitFor(() => isGenerating(), 10_000, 100)
        await waitFor(() => !isGenerating(), 24 * 3600_000, 500)
      } finally {
        await runStep('iib_hidden_regen_restore', 'restore')
        if (prevBatchCount != null) setNumber('txt2img_batch_count', prevBatchCount)
      }
      postRegenStatus(data, 'done')
    } finally {
      if (wasForever) {
        await delay(300)
        resumeForever()
      }
    }
  }
  imgTransferBus.addEventListener('message', async (ev) => {
    const data = ev.data
    if (
      typeof data !== 'object' ||
      (typeof data.IIB_container_id === 'string' && data.IIB_container_id !== IIB_container_id)
    ) {
      return
    }
    console.log('iib-message:', data)
    const appDoc = gradioApp()
    switch (data.event) {
      case 'click_hidden_button': {
        const btn = gradioApp().querySelector(`#${data.btnEleId}`)
        btn.click()
        break
      }
      case 'send_to_control_net': {
        data.type === 'img2img' ? window.switch_to_img2img() : window.switch_to_txt2img()
        await delay(100)
        const cn = appDoc.querySelector(`#${data.type}_controlnet`)
        const wrap = cn.querySelector('.label-wrap')
        if (!wrap.className.includes('open')) {
          wrap.click()
          await delay(100)
        }
        wrap.scrollIntoView()
        wrap.dispatchEvent(await createPasteEvent(data.url))
        break
      }
      case 'regenerate_txt2img': {
        regenerateQueue = regenerateQueue.then(() => regenerateTxt2img(data)).catch((e) => {
          console.error('iib regenerate failed', e)
          postRegenStatus(data, 'error', String(e?.message ?? e))
        })
        break
      }
      case 'send_to_character_builder': {
        // sd-prompt-lab's Builder: it switches to its tab and replaces both the Character tags and the Prompt lines
        const send = window.sdPromptLabSendToBuilder || window.sdPromptLabSendToCharacterBuilder
        if (typeof send !== 'function') {
          console.error('iib: sd-prompt-lab Builder is not installed')
          break
        }
        await send({ positive: data.positive, negative: data.negative })
        break
      }
      case 'send_to_outpaint': {
        switch2targetTab(getTabIdxById('openOutpaint'))
        await delay(100)
        const iframe = appDoc.querySelector('#openoutpaint-iframe')
        openoutpaint_send_image(await imgUrl2DataUrl(data.url))
        iframe.contentWindow.postMessage({
          key: appDoc.querySelector('#openoutpaint-key').value,
          type: 'openoutpaint/set-prompt',
          prompt: data.prompt,
          negPrompt: data.negPrompt
        })
        break
      }
    }

    function imgUrl2DataUrl(imgUrl) {
      return new Promise((resolve, reject) => {
        fetch(imgUrl)
          .then((response) => response.blob())
          .then((blob) => {
            const reader = new FileReader()
            reader.readAsDataURL(blob)
            reader.onloadend = function () {
              const dataURL = reader.result
              resolve(dataURL)
            }
          })
          .catch((error) => reject(error))
      })
    }

    async function createPasteEvent(imgUrl) {
      const response = await fetch(imgUrl)
      const imageBlob = await response.blob()
      const imageFile = new File([imageBlob], 'image.jpg', {
        type: imageBlob.type,
        lastModified: Date.now()
      })
      const dataTransfer = new DataTransfer()
      dataTransfer.items.add(imageFile)
      const pasteEvent = new ClipboardEvent('paste', {
        clipboardData: dataTransfer,
        bubbles: true
      })
      return pasteEvent
    }
  })
})
