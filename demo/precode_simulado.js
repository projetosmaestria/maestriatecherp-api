// Simulador da API da Precode (só as etiquetas de expedição) para o ambiente demo e os testes. Dados fictícios; nada sai
// da máquina.
// Sozinho: node demo/precode_simulado.js [porta]   (padrão 3154; a empresa demo usa URL_PRECODE=http://127.0.0.1:3154)
// Nos testes: const sim = require('./demo/precode_simulado').criar(); const porta = await sim.ouvir(0); ... sim.fechar()
//
// GET /labels/generateLabels?orders=<código>&responseType=json|pdf|zpl com Authorization: token-demo. O código que começa
// com 9 responde 400 (etiqueta ainda não liberada) e o que começa com 8 responde 200 com uma mensagem no lugar do arquivo.
const http = require('http');
const { PDFDocument, StandardFonts } = require('pdf-lib');

const TOKEN = 'token-demo';

async function pdfDe(codigo) {
  const doc = await PDFDocument.create();
  const pagina = doc.addPage([283, 425]);
  const fonte = await doc.embedFont(StandardFonts.HelveticaBold);
  pagina.drawRectangle({ x: 8, y: 8, width: 267, height: 409, borderWidth: 1 });
  ['ETIQUETA DE DEMONSTRACAO', `Pedido ${codigo}`, 'Cliente Exemplo', 'Rua das Flores, 100', 'Curitiba/PR'].forEach((t, i) => pagina.drawText(t, { x: 20, y: 380 - i * 24, size: 13, font: fonte }));
  return Buffer.from(await doc.save());
}

/** ZIP sem compressão com um arquivo. */
function zipDe(nome, texto) {
  const n = Buffer.from(nome);
  const d = Buffer.from(texto, 'latin1');
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt32LE(d.length, 18); local.writeUInt32LE(d.length, 22); local.writeUInt16LE(n.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt32LE(d.length, 20); central.writeUInt32LE(d.length, 24); central.writeUInt16LE(n.length, 28);
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(1, 8); fim.writeUInt16LE(1, 10); fim.writeUInt32LE(46 + n.length, 12); fim.writeUInt32LE(30 + n.length + d.length, 16);
  return Buffer.concat([local, n, d, central, n, fim]);
}

function criar() {
  const chamadas = [];
  const servidor = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://local');
    const codigo = url.searchParams.get('orders') || '';
    const tipo = url.searchParams.get('responseType');
    chamadas.push(`${codigo}:${tipo}`);
    const json = (status, corpo) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(corpo)); };
    if (req.headers.authorization !== TOKEN) return json(401, { codigoErro: '401', mensagem: 'Token inválido' });
    if (!url.pathname.endsWith('/labels/generateLabels')) return json(404, { mensagem: 'Caminho não encontrado' });
    if (codigo.startsWith('9')) return json(400, { codigoErro: '17', mensagem: 'Etiqueta ainda não liberada pelo marketplace' });
    if (tipo === 'json' || codigo.startsWith('8')) return json(200, codigo.startsWith('8') ? { mensagem: 'Pedido sem etiqueta' } : { orders: [codigo] });
    const corpo = tipo === 'pdf' ? await pdfDe(codigo) : zipDe(`${codigo}.txt`, `^XA^FO50,50^A0N,40,40^FDPedido ${codigo}^FS^XZ`);
    res.writeHead(200, { 'Content-Type': tipo === 'pdf' ? 'application/pdf' : 'application/zip' });
    return res.end(corpo);
  });
  return {
    chamadas, zipDe,
    ouvir: (porta) => new Promise((ok) => { servidor.listen(porta, '127.0.0.1', () => ok(servidor.address().port)); }),
    fechar: () => new Promise((ok) => { servidor.close(ok); }),
  };
}

module.exports = { criar, zipDe, TOKEN };
if (require.main === module) criar().ouvir(Number(process.argv[2]) || 3154).then((p) => console.log(`Precode simulada em http://127.0.0.1:${p}`));
