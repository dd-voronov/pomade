// Added to a copy of the hello fixture (`e2e/app-view-popup.spec.ts`): what an app does for a view of
// its own in a popup. It draws one session per rectangle it hears (`popups.changed` `views`) — a log
// that streams and scrolls, and a text field — and nothing else: the header, the edge and the rolled-up
// lines are Pomade's. `window.__views` is the spec's surface.
;(function () {
  'use strict'

  var views = {}
  window.__views = { keys: [], sent: [], escapes: 0, scrims: 0, line: line }

  function line(key, text) {
    var log = views[key].querySelector('.sv-log')
    var p = document.createElement('p')
    p.textContent = text
    log.appendChild(p)
  }

  function draw(key) {
    var el = document.createElement('section')
    el.className = 'sv'
    el.dataset.view = key
    el.innerHTML =
      '<div class="sv-log" tabindex="0"></div>' +
      '<form class="sv-foot"><div class="sv-state">Working… 4m 05s</div>' +
      '<input autocomplete="off" placeholder="Message to the crewmate" aria-label="Message to the crewmate"></form>'
    views[key] = el
    for (var i = 1; i <= 60; i++) line(key, '● Bash(pnpm test settings-' + i + ')')
    var input = el.querySelector('input')
    el.querySelector('form').addEventListener('submit', function (e) {
      e.preventDefault()
      window.__views.sent.push(input.value)
      line(key, '> ' + input.value)
      input.value = ''
    })
    el.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') window.__views.escapes++
    })
    document.getElementById('screen').appendChild(el)
    return el
  }

  window.addEventListener('message', function (e) {
    var msg = e.data
    if (!msg || msg.channel !== 'pomade' || msg.type !== 'event' || msg.name !== 'popups.changed') return
    var now = msg.payload.views
    var before = window.__views.keys
    window.__views.keys = now.map(function (v) {
      return v.key
    })
    Object.keys(views).forEach(function (key) {
      views[key].hidden = window.__views.keys.indexOf(key) < 0
    })
    now.forEach(function (v) {
      var isNew = !views[v.key]
      var el = views[v.key] || draw(v.key)
      el.style.left = v.rect.left + 'px'
      el.style.top = v.rect.top + 'px'
      el.style.width = v.rect.width + 'px'
      el.style.height = v.rect.height + 'px'
      var log = el.querySelector('.sv-log')
      if (isNew) log.scrollTop = log.scrollHeight
      // Pomade gives this frame the keyboard for a view that comes to show; the field in it takes it.
      if (before.indexOf(v.key) < 0) el.querySelector('input').focus()
    })
  })

  document.getElementById('popup-scrim').addEventListener('click', function () {
    window.__views.scrims++
  })
})()
