// Simulador da API dos Correios (pré-postagem e preço) para o ambiente demo e os testes. Dados fictícios; nada sai da
// máquina. Nenhum teste do SAX Web chama os Correios de verdade.
// Sozinho: node demo/correios_simulado.js [porta]   (padrão 3101; a API usa CORREIOS_URL=http://127.0.0.1:3101)
// Nos testes: const sim = require('./demo/correios_simulado').criar(); const porta = await sim.ouvir(0); ... sim.fechar()
//
// Acesso: usuário "correios-demo", senha "senha-ficticia"; contrato 9912000001 na lista de serviços. O PDF responde PPN-288 (ainda em preparo) na primeira busca de
// cada recibo (config.demoras). Controle: GET /_simulador/estado, POST /_simulador/reiniciar, POST /_simulador/config
// { demoras, falharPreco, falharPostagem, semResposta }.
const http = require('http');
const { PDFDocument, StandardFonts } = require('pdf-lib');

const USUARIO = 'correios-demo';
const SENHA = 'senha-ficticia';
const CONTRATO = '9912000001';
const SERVICOS = [['03220', 'SEDEX CONTRATO AG'], ['03298', 'PAC CONTRATO AG'], ['04227', 'CORREIOS MINI ENVIOS'], ['03140', 'SEDEX 12 CONTRATO AG'], ['03158', 'SEDEX 10 CONTRATO AG']]
  .map(([codigo, descricao]) => ({ codigo, descricao }));
const PADRAO = { demoras: 1, falharPreco: false, falharPostagem: false, semResposta: false };

async function pdfDe(p) {
  const doc = await PDFDocument.create();
  const pagina = doc.addPage([301, 391]);
  const fonte = await doc.embedFont(StandardFonts.Helvetica);
  const negrito = await doc.embedFont(StandardFonts.HelveticaBold);
  const linha = (t, y, tam = 10, f = fonte) => pagina.drawText(String(t || '').replace(/[^\x20-\xFF]/g, ' '), { x: 16, y, size: tam, font: f });
  const pessoa = (titulo, x, y) => {
    linha(titulo, y, 9, negrito);
    linha(x.nome, y - 14);
    linha(`${x.endereco.logradouro}, ${x.endereco.numero} ${x.endereco.complemento || ''}`, y - 27);
    linha(`${x.endereco.bairro} - ${x.endereco.cidade}/${x.endereco.uf}`, y - 40);
    linha(`CEP ${x.endereco.cep}`, y - 54, 12, negrito);
  };
  pagina.drawRectangle({ x: 8, y: 8, width: 285, height: 375, borderWidth: 1 });
  linha('ETIQUETA DE DEMONSTRACAO', 362, 13, negrito);
  linha(`Servico ${p.corpo.codigoServico}   NF ${p.corpo.numeroNotaFiscal}   Peso ${p.corpo.pesoInformado} g`, 344, 9);
  linha(p.codigo, 308, 20, negrito);
  for (let i = 0; i < 62; i += 1) pagina.drawRectangle({ x: 16 + i * 4.3, y: 254, width: (p.codigo.charCodeAt(i % 13) * (i + 3)) % 3 + 0.8, height: 44 });
  pessoa('DESTINATARIO', p.corpo.destinatario, 230);
  pessoa('REMETENTE', p.corpo.remetente, 130);
  return Buffer.from(await doc.save()).toString('base64');
}

function criar() {
  const novo = () => ({ postagens: new Map(), recibos: new Map(), tokens: new Set(), chamadas: [] });
  let estado = novo();
  let config = { ...PADRAO };
  let sequencia = 0;

  async function tratar(metodo, url, consulta, corpo, autorizacao) {
    if (url === '/token/v1/autentica/cartaopostagem') {
      if (autorizacao !== `Basic ${Buffer.from(`${USUARIO}:${SENHA}`).toString('base64')}`) return [401, { msgs: ['Credenciais inválidas.'] }];
      const token = `token-ficticio-${Date.now()}-${estado.tokens.size}`;
      estado.tokens.add(token);
      return [201, { token, expiraEm: new Date(Date.now() + 20 * 3600000).toISOString().slice(0, 19) }];
    }
    if (!estado.tokens.has(String(autorizacao || '').replace('Bearer ', ''))) return [401, { msgs: ['Token inválido ou expirado.'] }];
    if (metodo === 'POST' && url === '/prepostagem/v1/prepostagens') {
      if (config.falharPostagem) return [400, { msgs: ['PPN-100: O CEP do destinatário não existe na base dos Correios.'] }];
      sequencia += 1;
      const id = `PRdemo${Date.now()}${sequencia}`;
      const codigo = `DM${String(Date.now() + sequencia).slice(-9)}BR`;
      estado.postagens.set(id, { id, codigo, corpo });
      if (config.semResposta) return null;
      return [200, { id, codigoObjeto: codigo }];
    }
    if (metodo === 'POST' && url === '/prepostagem/v1/prepostagens/rotulo/assincrono/pdf') {
      const id = ((corpo && corpo.idsPrePostagem) || [])[0];
      if (!estado.postagens.has(id)) return [404, { msgs: ['PPN-291: Pré-postagem não encontrada.'] }];
      sequencia += 1;
      const recibo = `recibo-demo-${Date.now()}-${sequencia}`;
      estado.recibos.set(recibo, { id, faltam: config.demoras });
      return [200, { idRecibo: recibo }];
    }
    let m = /^\/prepostagem\/v1\/prepostagens\/rotulo\/download\/assincrono\/(.+)$/.exec(url);
    if (m) {
      const r = estado.recibos.get(m[1]);
      if (!r) return [404, { msgs: ['PPN-290: Recibo não encontrado.'] }];
      if (r.faltam > 0) { r.faltam -= 1; return [400, { msgs: ['PPN-288: O rótulo ainda está sendo processado.'] }]; }
      return [200, { nome: 'etiqueta.pdf', dados: await pdfDe(estado.postagens.get(r.id)) }];
    }
    m = /^\/prepostagem\/v1\/prepostagens\/declaracaoconteudo\/(.+)$/.exec(url);
    if (m) {
      const p = estado.postagens.get(m[1]);
      if (!p) return [404, { msgs: ['PPN-291: Pré-postagem não encontrada.'] }];
      const itens = p.corpo.itensDeclaracaoConteudo.map((i, k) => `<tr><td>${k + 1}</td><td>${i.conteudo.replace(/</g, '&lt;')}</td><td>${i.quantidade}</td><td>${i.valor}</td></tr>`).join('');
      return [200, `<html><head><meta charset="utf-8"><style>body{font-family:Arial;padding:16px}td,th{border:1px solid #333;padding:4px 8px}table{border-collapse:collapse;width:100%}</style></head><body><h2>DECLARAÇÃO DE CONTEÚDO (demonstração)</h2><p><b>Remetente:</b> ${p.corpo.remetente.nome}<br><b>Destinatário:</b> ${p.corpo.destinatario.nome}<br><b>Objeto:</b> ${p.codigo}</p><table><tr><th>Item</th><th>Conteúdo</th><th>Quant.</th><th>Valor</th></tr>${itens}</table></body></html>`];
    }
    m = /^\/preco\/v1\/nacional\/(\w+)$/.exec(url);
    if (m) {
      if (config.falharPreco) return [400, { msgs: ['PRC-101: Peso acima do limite do serviço.'] }];
      return [200, { coProduto: m[1], pcFinal: (18 + Number(consulta.get('psObjeto') || 0) * 0.004).toFixed(2).replace('.', ',') }];
    }
    m = /^\/meucontrato\/v1\/empresas\/(\d+)\/contratos\/(\d+)\/cartoes\/(\d+)\/servicos$/.exec(url);
    if (m) return m[2] === CONTRATO ? [200, { itens: SERVICOS }] : [404, { msgs: ['MCT-010: Contrato não encontrado para o CNPJ informado.'] }];
    return [404, { msgs: ['Rota não encontrada.'] }];
  }

  const servidor = http.createServer((req, res) => {
    let bruto = '';
    req.on('data', (c) => { bruto += c; });
    req.on('end', async () => {
      const responder = (status, conteudo) => {
        const html = typeof conteudo === 'string';
        res.writeHead(status, { 'Content-Type': `${html ? 'text/html' : 'application/json'}; charset=utf-8` });
        res.end(html ? conteudo : JSON.stringify(conteudo));
      };
      let corpo = null;
      try { corpo = bruto ? JSON.parse(bruto) : null; } catch (e) { return responder(400, { msgs: ['JSON inválido.'] }); }
      const u = new URL(req.url, 'http://local');
      if (u.pathname === '/_simulador/estado') return responder(200, { postagens: [...estado.postagens.values()], recibos: estado.recibos.size, chamadas: estado.chamadas });
      if (u.pathname === '/_simulador/reiniciar') { estado = novo(); config = { ...PADRAO }; return responder(200, { ok: true }); }
      if (u.pathname === '/_simulador/config') { config = { ...config, ...(corpo || {}) }; return responder(200, config); }
      estado.chamadas.push(`${req.method} ${u.pathname}${u.search}`);
      try {
        const r = await tratar(req.method, u.pathname, u.searchParams, corpo, req.headers.authorization);
        if (!r) return req.socket.destroy();
        return responder(...r);
      } catch (e) { return responder(500, { msgs: [`Erro no simulador: ${e.message}`] }); }
    });
  });

  return {
    ouvir: (porta = 0) => new Promise((ok) => { servidor.listen(porta, '127.0.0.1', () => ok(servidor.address().port)); }),
    fechar: () => new Promise((ok) => { servidor.close(ok); }),
    configurar: (c) => { config = { ...config, ...c }; },
    reiniciar: () => { estado = novo(); config = { ...PADRAO }; },
    expirarTokens: () => estado.tokens.clear(),
    esquecerRecibos: () => estado.recibos.clear(),
    postagens: () => [...estado.postagens.values()],
    chamadas: () => estado.chamadas,
  };
}

module.exports = { criar, USUARIO, SENHA, CONTRATO };

if (require.main === module) {
  const porta = Number(process.argv[2]) || 3101;
  criar().ouvir(porta).then((p) => console.log(`Correios simulados em http://127.0.0.1:${p}`));
}
