# HEY JHOW Lab — página Web Bluetooth para Bluefy (iPhone)

Abra a página publicada no navegador **Bluefy** (App Store, Web Bluetooth no iOS).

1. Toque em **Conectar óculos** e escolha `W AI 3_C8B4`. A v2 usa `acceptAllDevices` porque o Bluefy pode não aplicar filtros `namePrefix`. Feche apps de outros celulares que estejam conectados aos óculos antes de buscar: enquanto conectados, eles não anunciam. O site obtém o serviço proprietário de grandes dados por GATT; não é necessário parear nos Ajustes.
2. O site ativa as notificações e consulta informação, bateria e volume.
3. Toque em **Capturar prévia** (a câmera só é acionada por esse botão), aguarde a miniatura remontada. **Miniaturas existentes** apenas lê a última imagem.
4. Toque em **Compartilhar / salvar imagem**, salve em Fotos e anexe essa imagem no Jhow existente (atalho na tela inicial). Esta página web não automatiza o envio ao Jhow porque o portal não permite autenticação cross-origin; o APK Android 0.3.1 é a referência de integração automática validada.

Sem vídeo, sem gravação de áudio, sem OTA, sem alterar firmware. Nenhum segredo, login ou token fica nesta página.

O código JavaScript reutiliza os mesmos vetores e CRC-16 do protocolo aprovado. `app.js` foi testado com as fixtures reais de info/bateria/volume e os quadros de captura/miniatura.
