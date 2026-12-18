/* HEY JHOW Lab — Web Bluetooth / Bluefy bench.
 * Wire helpers mirror the owner-approved protocol in docs/hardware-fixtures.json.
 * No credentials, tokens or analytics are present in this page. */
(function () {
  'use strict';

  const SERVICE_LARGE = 'de5bf728-d711-4e47-af26-65e3012a5dc7';
  const CHAR_NOTIFY = 'de5bf729-d711-4e47-af26-65e3012a5dc7';
  const CHAR_WRITE = 'de5bf72a-d711-4e47-af26-65e3012a5dc7';
  const OPTIONAL_SERVICES = [SERVICE_LARGE, '6e40fff0-b5a3-f393-e0a9-e50e24dcca9e', '0000180a-0000-1000-8000-00805f9b34fb'];
  const $ = (id) => document.getElementById(id);

  function crc16(bytes) {
    let crc = 0xffff;
    for (const b of bytes) {
      crc ^= b;
      for (let i = 0; i < 8; i++) crc = (crc & 1) ? ((crc >>> 1) ^ 0xa001) : (crc >>> 1);
    }
    return crc & 0xffff;
  }
  function buildFrame(cmd, payload) {
    const p = Uint8Array.from(payload || []);
    if (!p.length) return Uint8Array.from([0xbc, cmd, 0, 0, 0xff, 0xff]);
    const c = crc16(p);
    return Uint8Array.from([0xbc, cmd, p.length & 0xff, (p.length >> 8) & 0xff, c & 0xff, (c >> 8) & 0xff, ...p]);
  }
  function hex(bytes) { return Array.from(bytes, b => b.toString(16).padStart(2, '0').toUpperCase()).join(' '); }
  function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
  function u16(p, i) { return p[i] | (p[i + 1] << 8); }
  function cleanError(e) { return (e && e.message) ? e.message : String(e); }

  // Expose only wire helpers for offline tests in Node; browser state is private below.
  if (typeof globalThis !== 'undefined' && globalThis.__HEY_JHOW_TEST__) {
    globalThis.HEY_JHOW_WIRE__ = { crc16, buildFrame, hex };
  }

  const logLines = [];
  function log(line) {
    const d = new Date();
    const stamp = [d.getHours(), d.getMinutes(), d.getSeconds()].map(n => String(n).padStart(2, '0')).join(':') + '.' + String(d.getMilliseconds()).padStart(3, '0');
    logLines.push(stamp + '  ' + line);
    if (logLines.length > 180) logLines.splice(0, logLines.length - 180);
    const el = $('log'); el.textContent = logLines.join('\n'); el.scrollTop = el.scrollHeight;
  }
  function setStatus(text) { $('connStatus').textContent = text; log(text); }
  function supportsBluetooth() { return !!(navigator.bluetooth && navigator.bluetooth.requestDevice); }

  let device = null, gatt = null, notifyChar = null, writeChar = null, channelReady = false;
  let writeQueue = [], writeBusy = false, lastWrite = 0;
  let rxBuf = [];
  let thumbParts = new Map(), thumbTotal = -1, thumbBytes = 0, thumbNextRequested = -1;
  let capturedBlob = null, capturedName = '', objectURL = '';

  function updateButtons() {
    for (const id of ['infoBtn', 'batteryBtn', 'volumeBtn', 'previewBtn', 'photoBtn', 'thumbsBtn']) $(id).disabled = !channelReady;
    $('shareBtn').disabled = !capturedBlob;
  }
  function setBrowserHint() {
    if (!supportsBluetooth()) {
      $('browserPill').textContent = 'Web Bluetooth indisponível aqui';
      $('browserPill').classList.add('warn');
      $('connStatus').textContent = 'Este navegador não oferece Web Bluetooth. Abra esta página no Bluefy.';
      $('connectBtn').disabled = true; $('anyBtn').disabled = true;
    } else if (!window.isSecureContext) {
      $('browserPill').textContent = 'HTTPS necessário';
      $('browserPill').classList.add('warn');
    } else {
      $('browserPill').textContent = 'HEY JHOW · iPhone sem cabo';
    }
  }

  async function connect(anyDevice) {
    if (!supportsBluetooth()) { setStatus('Abra no Bluefy: este navegador não tem Web Bluetooth.'); return; }
    channelReady = false; updateButtons(); writeQueue = [];
    $('connectBtn').disabled = true; $('anyBtn').disabled = true;
    try {
      setStatus(anyDevice ? 'Escolha um aparelho BLE na lista…' : 'Escolha “W AI 3_C8B4” na lista de aparelhos…');
      const options = anyDevice
        ? { acceptAllDevices: true, optionalServices: OPTIONAL_SERVICES }
        : { filters: [{ namePrefix: 'W AI' }, { namePrefix: 'WAI' }], optionalServices: OPTIONAL_SERVICES };
      device = await navigator.bluetooth.requestDevice(options);
      log('Aparelho escolhido: ' + (device.name || '(sem nome)') + ' · ' + device.id);
      device.addEventListener('gattserverdisconnected', onDisconnected);
      gatt = await device.gatt.connect();
      log('GATT conectado; obtendo serviço de grandes dados…');
      const service = await gatt.getPrimaryService(SERVICE_LARGE);
      notifyChar = await service.getCharacteristic(CHAR_NOTIFY);
      writeChar = await service.getCharacteristic(CHAR_WRITE);
      notifyChar.addEventListener('characteristicvaluechanged', onNotification);
      await notifyChar.startNotifications();
      rxBuf = [];
      channelReady = true;
      setStatus('Canal de notificação ativo. Consultando informações, bateria e volume…');
      $('connStatus').textContent = 'Canal de notificação ativo (' + (device.name || 'óculos') + '). Pronto para consultar e capturar.';
      updateButtons();
      enqueue(buildFrame(0x43, [0x00, 0x00]), 'consultar informações 0x43');
      enqueue(buildFrame(0x42, [0x00, 0x00]), 'consultar bateria 0x42');
      enqueue(buildFrame(0x51, [0x01]), 'consultar volume 0x51');
    } catch (e) {
      const message = cleanError(e);
      setStatus('Não foi possível conectar: ' + message);
      log('Falha na conexão: ' + message);
      channelReady = false; updateButtons();
    } finally {
      $('connectBtn').disabled = false; $('anyBtn').disabled = false;
    }
  }

  function onDisconnected() {
    channelReady = false; writeQueue = []; updateButtons();
    $('connStatus').textContent = 'Óculos desconectados. Toque “Conectar óculos” para voltar.';
    log('Evento: óculos desconectados.');
  }
  async function disconnect() {
    try { if (device && device.gatt.connected) device.gatt.disconnect(); } catch (e) { log('Desconectar: ' + cleanError(e)); }
  }

  function enqueue(frame, label) {
    if (!channelReady || !writeChar) { log('Canal ainda não está pronto; ' + label + ' não enviado.'); return; }
    writeQueue.push({ frame, label });
    pumpWrites();
  }
  async function pumpWrites() {
    if (writeBusy) return;
    writeBusy = true;
    try {
      while (writeQueue.length) {
        if (!channelReady || !writeChar) { writeQueue = []; break; }
        const item = writeQueue.shift();
        const wait = Math.max(0, lastWrite + 300 - Date.now());
        if (wait) await sleep(wait);
        lastWrite = Date.now();
        log('TX ' + item.label + ' → ' + hex(item.frame));
        if (writeChar.properties.writeWithoutResponse && typeof writeChar.writeValueWithoutResponse === 'function') {
          await writeChar.writeValueWithoutResponse(item.frame);
        } else {
          await writeChar.writeValueWithResponse(item.frame);
        }
      }
    } catch (e) {
      log('Falha de escrita GATT: ' + cleanError(e));
      $('connStatus').textContent = 'Falha de escrita GATT: ' + cleanError(e);
    } finally {
      writeBusy = false;
      if (writeQueue.length && channelReady) pumpWrites();
    }
  }

  function onNotification(event) {
    const dv = event.target.value;
    if (!dv) return;
    const chunk = new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength);
    for (const b of chunk) rxBuf.push(b);
    if (rxBuf.length > 2 * 1024 * 1024) { rxBuf = []; log('Buffer RX grande demais; limpo.'); return; }
    while (rxBuf.length) {
      let start = rxBuf.indexOf(0xbc);
      if (start < 0) { rxBuf = []; break; }
      if (start > 0) rxBuf.splice(0, start);
      if (rxBuf.length < 6) break;
      const length = rxBuf[2] | (rxBuf[3] << 8);
      const total = 6 + length;
      if (rxBuf.length < total) break;
      const raw = rxBuf.splice(0, total);
      const payload = Uint8Array.from(raw.slice(6));
      if (length === 0) {
        if ((raw[4] | (raw[5] << 8)) !== 0xffff) { log('Quadro vazio com CRC inesperado; ignorado.'); continue; }
      } else if (crc16(payload) !== (raw[4] | (raw[5] << 8))) {
        log('Quadro com CRC inválido; ignorado.'); continue;
      }
      handleFrame(raw[1], payload);
    }
  }

  function handleFrame(cmd, payload) {
    if (cmd === 0xfd) return handleThumbnailFrame(cmd, payload);
    if (cmd === 0x73) {
      const event = payload.length ? payload[0] : -1;
      log('Evento 0x73: código=0x' + event.toString(16).padStart(2, '0').toUpperCase() + ' · ' + hex(payload));
      if (event === 0x02) { log('Evento de reconhecimento recebido; solicitando miniaturas (somente leitura).'); requestThumbnails(); }
      return;
    }
    if (cmd === 0x41) {
      if (payload.length >= 2) {
        log('Controle 0x41: dataType=' + payload[1] + ' · payload=' + hex(payload));
      } else log('Controle 0x41 curto: ' + hex(payload));
      return;
    }
    if (cmd === 0x42) {
      const pct = payload.length ? payload[0] : -1;
      const charging = payload.length > 1 ? payload[1] : -1;
      $('queryOut').textContent = 'Bateria: ' + pct + '% · carregando=' + charging;
      log('Bateria: ' + pct + '% · carregando=' + charging);
      return;
    }
    if (cmd === 0x43) {
      let printable = '';
      for (const b of payload) if (b >= 0x20 && b < 0x7f) printable += String.fromCharCode(b); else printable += '.';
      $('queryOut').textContent = 'Informações recebidas de 0x43 (' + payload.length + ' bytes).\n' + printable.slice(0, 160);
      log('Resposta 0x43 recebida (' + payload.length + ' bytes).');
      return;
    }
    if (cmd === 0x51) {
      $('queryOut').textContent = 'Volume recebido de 0x51 (' + payload.length + ' bytes).\n' + hex(payload);
      log('Resposta 0x51 recebida (' + payload.length + ' bytes).');
      return;
    }
    log('Resposta recebida — cmd 0x' + cmd.toString(16).padStart(2, '0').toUpperCase() + ', ' + payload.length + ' bytes.');
  }

  function resetThumbnailState() { thumbParts = new Map(); thumbTotal = -1; thumbBytes = 0; thumbNextRequested = -1; }
  function requestThumbnails() {
    if (!channelReady) { log('Canal ainda não está pronto; miniaturas não serão solicitadas.'); return; }
    resetThumbnailState(); thumbNextRequested = 0;
    enqueue(buildFrame(0xfd, [0x01, 0x00, 0x00]), 'solicitar miniaturas — índice 0');
    $('captureStatus').textContent = 'Solicitando miniaturas via BLE…';
  }
  function requestThumbnailPage(index) {
    thumbNextRequested = index;
    enqueue(buildFrame(0xfd, [0x01, index & 0xff, (index >> 8) & 0xff]), 'solicitar miniatura — índice ' + index);
  }
  function handleThumbnailFrame(cmd, payload) {
    if (payload.length < 5) { log('Página de miniatura curta; ignorada.'); return; }
    const total = u16(payload, 1), index = u16(payload, 3), chunk = payload.slice(5);
    log('Página de miniatura: índice=' + index + ', total=' + total + ', bytes=' + chunk.length);
    if (total <= 0 || total > 256 || index >= total) { log('Metadados de miniatura inválidos; nenhuma imagem será montada.'); return; }
    if (thumbTotal === -1) thumbTotal = total;
    if (thumbTotal !== total) {
      log('Total de páginas mudou durante a leitura; pedido será reiniciado.');
      resetThumbnailState(); thumbTotal = total; requestThumbnailPage(0); return;
    }
    if (!thumbParts.has(index)) { thumbParts.set(index, chunk); thumbBytes += chunk.length; }
    if (thumbBytes > 4 * 1024 * 1024) { log('Miniatura excedeu o limite de 4 MiB; pedido descartado.'); resetThumbnailState(); return; }
    let next = 0; while (thumbParts.has(next)) next++;
    if (next >= total) {
      const image = new Uint8Array(thumbBytes); let at = 0;
      for (let i = 0; i < total; i++) { const part = thumbParts.get(i); if (!part) { log('Parte ausente na miniatura; nada foi entregue.'); return; } image.set(part, at); at += part.length; }
      const parts = total; resetThumbnailState();
      log('Miniatura completa: ' + image.length + ' bytes em ' + parts + ' páginas; início=' + hex(image.slice(0, 8)));
      publishCapturedImage(image, parts);
    } else if (next > thumbNextRequested) requestThumbnailPage(next);
  }
  function publishCapturedImage(image, parts) {
    let type = 'application/octet-stream', ext = 'bin';
    if (image.length > 2 && image[0] === 0xff && image[1] === 0xd8) { type = 'image/jpeg'; ext = 'jpg'; }
    else if (image.length > 8 && image[0] === 0x89 && image[1] === 0x50 && image[2] === 0x4e && image[3] === 0x47) { type = 'image/png'; ext = 'png'; }
    capturedBlob = new Blob([image], { type });
    capturedName = 'glasses-capture-' + new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '') + '.' + ext;
    if (objectURL) URL.revokeObjectURL(objectURL);
    objectURL = URL.createObjectURL(capturedBlob);
    const img = $('preview'); img.src = objectURL; img.style.display = 'block';
    const dl = $('downloadLink'); dl.href = objectURL; dl.download = capturedName; dl.style.display = 'inline-flex';
    $('imageMeta').textContent = image.length + ' bytes · ' + parts + ' páginas · ' + type + ' · ' + capturedName;
    $('captureStatus').textContent = 'Imagem real recebida dos óculos: ' + image.length + ' bytes em ' + parts + ' páginas. Ainda não saiu do aparelho.';
    $('shareBtn').disabled = false;
    updateButtons();
  }

  function queryInfo() { enqueue(buildFrame(0x43, [0x00, 0x00]), 'consultar informações 0x43'); }
  function queryBattery() { enqueue(buildFrame(0x42, [0x00, 0x00]), 'consultar bateria 0x42'); }
  function queryVolume() { enqueue(buildFrame(0x51, [0x01]), 'consultar volume 0x51'); }
  function capturePhoto() { if (channelReady) enqueue(buildFrame(0x41, [0x02, 0x01, 0x01]), 'CAPTURA EXPLÍCITA: foto'); }
  function capturePreview() {
    if (!channelReady) return;
    $('captureStatus').textContent = 'Gatilho de captura explícito enviado; aguardando evento 0x73 e miniaturas…';
    enqueue(buildFrame(0x41, [0x02, 0x01, 0x06, 0x02, 0x02, 0x02]), 'CAPTURA EXPLÍCITA: prévia/reconhecimento');
  }
  async function shareCapturedImage() {
    if (!capturedBlob) return;
    try {
      const file = new File([capturedBlob], capturedName, { type: capturedBlob.type });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: 'Imagem real dos óculos', text: 'Imagem capturada pelos óculos para o Jhow' });
        log('Imagem enviada à folha de compartilhamento do iOS.');
      } else {
        log('Compartilhamento de arquivo não disponível; use Baixar imagem.');
        $('downloadLink').click();
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      log('Compartilhar falhou: ' + cleanError(e) + ' — use Baixar imagem.');
    }
  }
  async function copyLog() {
    const text = logLines.join('\n');
    try { await navigator.clipboard.writeText(text); $('copyLogBtn').textContent = 'Copiado'; setTimeout(() => $('copyLogBtn').textContent = 'Copiar log', 1200); }
    catch (e) {
      const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } catch (_) {}
      ta.remove();
    }
  }

  $('connectBtn').addEventListener('click', () => connect(false));
  $('anyBtn').addEventListener('click', () => connect(true));
  $('infoBtn').addEventListener('click', queryInfo);
  $('batteryBtn').addEventListener('click', queryBattery);
  $('volumeBtn').addEventListener('click', queryVolume);
  $('photoBtn').addEventListener('click', capturePhoto);
  $('previewBtn').addEventListener('click', capturePreview);
  $('thumbsBtn').addEventListener('click', requestThumbnails);
  $('shareBtn').addEventListener('click', shareCapturedImage);
  $('copyLogBtn').addEventListener('click', copyLog);
  $('clearLogBtn').addEventListener('click', () => { logLines.length = 0; $('log').textContent = ''; });
  window.addEventListener('beforeunload', () => { try { if (device && device.gatt.connected) device.gatt.disconnect(); } catch (_) {} });
  setBrowserHint(); updateButtons();
})();
