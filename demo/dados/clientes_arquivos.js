// Fotos, anexos e produtos que o cliente possui (cadastro de clientes): imagens e PDF gerados aqui mesmo (nada de
// arquivo externo), um anexo gravado "no computador" pelo desktop (só o caminho), produtos ligados a produtos do
// cadastro e um usado numa ordem de serviço (exclusão bloqueada) — tudo fictício, para os testes e os prints da wiki.
const u = require('./util');

/** Foto JPG (o formato que o desktop exibe) desenhada por código: fachada simples com o nome e uma cor. */
async function foto(texto, cor) {
  const sharp = require('sharp');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420">
    <rect width="640" height="420" fill="#dfe7ee"/>
    <rect x="80" y="140" width="480" height="230" fill="${cor}"/>
    <polygon points="60,150 320,50 580,150" fill="#375265"/>
    <rect x="280" y="250" width="80" height="120" fill="#ffffff" opacity=".85"/>
    <rect x="130" y="200" width="90" height="70" fill="#ffffff" opacity=".7"/>
    <rect x="420" y="200" width="90" height="70" fill="#ffffff" opacity=".7"/>
    <text x="320" y="405" font-family="Arial, sans-serif" font-size="22" text-anchor="middle" fill="#1f2937">${texto}</text>
  </svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 80 }).toBuffer();
}

/** PDF pequeno de uma página (pdfkit, já usado pela API). */
function pdf(titulo, linhas) {
  const PDFDocument = require('pdfkit');
  return new Promise((resolve) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50 });
    const partes = [];
    doc.on('data', (p) => partes.push(p));
    doc.on('end', () => resolve(Buffer.concat(partes)));
    doc.fontSize(18).text(titulo).moveDown();
    doc.fontSize(11);
    linhas.forEach((l) => doc.text(l).moveDown(0.5));
    doc.moveDown().fontSize(9).fillColor('#666').text('Documento fictício gerado para o ambiente de demonstração do SAX Web.');
    doc.end();
  });
}

async function gerar() {
  const T = u.T;
  const clientes = await u.sql(`SELECT CODIGO, TRIM(COALESCE(NULLIF(APELIDO, ''), NOME)) nome FROM ${T('publico', 'cad_clie')} ORDER BY CODIGO LIMIT 4`);
  if (clientes.length < 3) return;
  const [a, b, c] = clientes;
  await u.sql(`DELETE FROM ${T('publico', 'fotos_clie')} WHERE CLIENTE IN (?)`, [clientes.map((x) => x.CODIGO)]);
  await u.sql(`DELETE FROM ${T('principal', 'anexos_cliente')} WHERE LIG_ID_CLIENTE IN (?)`, [clientes.map((x) => x.CODIGO)]);

  // Fotos (gravadas no banco, como o desktop com "Imagem no banco de dados")
  const fotos = [
    [a, 1, 'Fachada da loja', await foto('Fachada da loja', '#c7a27c')],
    [a, 2, 'Entrada de mercadorias', await foto('Doca de recebimento', '#9fb7a5')],
    [a, 3, 'Placa de identificação', await foto('Placa na esquina', '#b7a1c4')],
    [b, 1, 'Fachada', await foto('Fachada do escritório', '#a7bed3')],
  ];
  await u.inserir('publico', 'fotos_clie', fotos.map(([cl, seq, descricao, img]) => ({ CLIENTE: cl.CODIGO, SEQ: seq, DESCRICAO: descricao, FOTO: img })));

  // Anexos: dois no banco (PDF) e um gravado pelo desktop no computador (CAMINHO: só o caminho fica no banco)
  const contrato = await pdf('Contrato de fornecimento', [`Cliente: ${a.nome}`, 'Vigência: 12 meses, renovação automática.', 'Condição de pagamento: 28 dias.']);
  const ficha = await pdf('Ficha cadastral', [`Cliente: ${b.nome}`, 'Referências comerciais conferidas.', 'Limite de crédito sugerido: R$ 15.000,00.']);
  await u.inserir('principal', 'anexos_cliente', [
    { LIG_ID_CLIENTE: a.CODIGO, DESCRICAO: 'Contrato de fornecimento', TIPO_ARQUIVO: '.PDF', BLOB_ANEXO: contrato, DATA_CADASTRO: u.dia(-90), DATA_ALTERACAO: u.dia(-90), TIPO_ARMAZENAMENTO: 'BANCO', PATH_ANEXO: '', NOME_ARQUIVO: `${a.CODIGO}-Contrato de fornecimento.PDF` },
    { LIG_ID_CLIENTE: a.CODIGO, DESCRICAO: 'Alvará de funcionamento', TIPO_ARQUIVO: '.PDF', BLOB_ANEXO: null, DATA_CADASTRO: u.dia(-400), DATA_ALTERACAO: u.dia(-400), TIPO_ARMAZENAMENTO: 'CAMINHO', PATH_ANEXO: 'C:\\XKEY-SAX\\CLIENTES\\', NOME_ARQUIVO: `${a.CODIGO}-Alvará de funcionamento.PDF` },
    { LIG_ID_CLIENTE: b.CODIGO, DESCRICAO: 'Ficha cadastral', TIPO_ARQUIVO: '.PDF', BLOB_ANEXO: ficha, DATA_CADASTRO: u.dia(-30), DATA_ALTERACAO: u.dia(-30), TIPO_ARMAZENAMENTO: 'BANCO', PATH_ANEXO: '', NOME_ARQUIVO: `${b.CODIGO}-Ficha cadastral.PDF` },
  ]);

  // Produtos que o cliente possui (pela API, para o histórico do cliente ter inclusões e uma alteração reais)
  const produtos = await u.sql(`SELECT CODIGO, TRIM(DESCRICAO) descricao FROM ${T('publico', 'cad_prod')} ORDER BY CODIGO LIMIT 3`);
  const itens = [
    [a, { descricao: 'Compressor de ar 50 litros', patrimonio: 'PAT-0142', serie: 'CMP50-88731', modelo: 'CA-50', voltagem: '220V', cor: 'Vermelho', acessorio: 'Mangueira e bico', defeito: 'Sem defeito informado', produto: produtos[0] ? produtos[0].CODIGO : 0 }],
    [a, { descricao: 'Furadeira de impacto', patrimonio: 'PAT-0157', serie: 'FI-2290', modelo: 'FI 750', voltagem: '127V', cor: 'Azul', acessorio: 'Maleta', defeito: 'Mandril com folga' }],
    [c, { descricao: 'Lavadora de alta pressão', patrimonio: '', serie: 'LAP-4410', modelo: 'Pro 1800', voltagem: '220V', cor: 'Amarelo', acessorio: 'Lança', defeito: 'Perde pressão' }],
  ];
  // Reexecutável: tira só os itens desta etapa
  await u.sql(`DELETE FROM ${T('publico', 'prod_clie')} WHERE CLIENTE IN (?) AND DESCRICAO IN (?)`, [clientes.map((x) => x.CODIGO), itens.map(([, i]) => i.descricao)]);
  const codigos = [];
  for (const [cl, corpo] of itens) {
    const r = await u.api('POST', `/cliente/${cl.CODIGO}/produtos_possui`, corpo, { tolerar: true });
    if (r && r.codigo) { codigos.push([cl, r.codigo, corpo]); continue; }
    // API demo antiga (sem a rota): grava direto, com CODIGO = ID como o desktop
    const id = await u.inserir('publico', 'prod_clie', [{ CLIENTE: cl.CODIGO, CODIGO: -Date.now() % 1000000, PRODUTO: corpo.produto || 0, DESCRICAO: corpo.descricao, PATRIMONIO: corpo.patrimonio, SERIE: corpo.serie,
      MODELO: corpo.modelo, VOLTAGEM: corpo.voltagem, COR: corpo.cor, ACESSORIO: corpo.acessorio, DEFEITO: corpo.defeito }]);
    await u.sql(`UPDATE ${T('publico', 'prod_clie')} SET CODIGO = ID WHERE ID = ?`, [id]);
    codigos.push([cl, id, corpo]);
  }
  // Alteração pela API (o histórico mostra o antes → depois)
  if (codigos[1]) await u.api('PUT', `/cliente/${a.CODIGO}/produtos_possui/${codigos[1][1]}`, { ...codigos[1][2], defeito: 'Mandril com folga; trocar escovas' }, { tolerar: true });
  // Produto usado numa ordem de serviço/orçamento do cliente: a exclusão responde 409
  if (codigos[0]) {
    await u.sql(`UPDATE ${T('principal', 'cad_orca')} SET COD_PROD_OS = ? WHERE CLIENTE = ? ORDER BY CODIGO LIMIT 1`, [codigos[0][1], a.CODIGO]).catch(() => {});
  }
}

module.exports = { gerar };
