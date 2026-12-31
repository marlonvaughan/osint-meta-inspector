# OSINT Meta Inspector (Extensão Chrome MV3)

Extensão de **OSINT (Open Source Intelligence)** para extração local de metadados de imagens, PDFs, documentos Office e mídias da web, acionada diretamente pelo **menu de contexto do botão direito do mouse**.

## Recursos Principais

- **Seletor Visual (Picker)**: botão "Selecionar na Página" no painel ativa um modo em que o ponteiro destaca a imagem/vídeo sob o mouse (inclusive sob elementos sobrepostos, como no X/Twitter, e imagens de fundo CSS); clique extrai, Esc ou botão direito cancela.
- **Menu de Contexto (Botão Direito)**:
  - **Em imagens/vídeos/áudios**: extrai EXIF, GPS, IPTC, XMP, comentários, tags ID3/QuickTime e thumbnails embutidas.
  - **Em links**: baixa e analisa arquivos linkados (`.pdf`, `.docx`, `.xlsx`, `.pptx`, `.jpg`, `.png`, `.tiff`, `.webp`, `.svg`, `.mp3`, `.mp4`, etc.).
  - **Na página atual**: se for um PDF/imagem aberto diretamente na aba, extrai seus metadados; se for uma página HTML, lista `<meta>` tags, imagens e documentos linkados para extração em 1 clique.
- **Formatos Suportados (100% local, sem envio a servidores externos)**:
  - **Imagens**: JPEG (EXIF/TIFF IFD0/ExifIFD/GPS/Interop/Thumbnail, XMP, IPTC-IIM, COM), PNG (`IHDR`, `tEXt`, `zTXt`, `iTXt`/XMP, `eXIf`, `tIME`, `pHYs`, parâmetros de IA generativa), TIFF, WebP (`EXIF`, `XMP`), GIF (comentários e XMP), SVG (`<metadata>`, títulos, descrições, comentários).
  - **Documentos**: PDF (versão, dicionário `/Info`, datas, XMP comprimido ou plano, detecção de `/Encrypt`, `/JavaScript`, `/OpenAction`, `/EmbeddedFiles`, `/URI`s), Office OOXML (`DOCX`, `XLSX`, `PPTX` — `core.xml`, `app.xml`, `custom.xml`, autores de comentários, contagem de mídias embutidas) e OpenDocument (`ODT`, `ODS`, `ODP`).
  - **Mídia & Streams**: MP3 (ID3v2), MP4/MOV/M4A/fMP4 (átomos QuickTime, datas `mvhd`, coordenadas GPS ISO-6709 `©xyz`), HLS (`.m3u8` master/media playlists com sondagem automática de variante e `init.mp4`), MPEG-DASH (`.mpd`) e MPEG-TS (`.ts`/`.m2ts`).
- **Inteligência OSINT & Forense**:
  - Conversão automática de GPS para decimal com links diretos para **Google Maps** e **OpenStreetMap**.
  - Destaque de identidades, autores, empresas, modelos de câmera/lente, números de série, softwares e linha do tempo.
  - Cálculo de hashes **SHA-256** e **SHA-1** e detecção de divergência entre extensão e assinatura binária (magic bytes).
  - Exportação para **JSON**, **CSV** e **Markdown**.

## Como Instalar no Google Chrome

1. Abra `chrome://extensions` no Chrome (ou Edge/Brave).
2. Ative o **Modo do desenvolvedor** (Developer mode) no canto superior direito.
3. Clique em **Carregar sem compactação** (Load unpacked).
4. Selecione a pasta `d:\DEV\osint-meta-inspector`.
5. Pronto! Clique com o botão direito em qualquer imagem, link de PDF/documento ou página para testar.
