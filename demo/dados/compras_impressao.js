// Impressão do orçamento de compra (PDF para enviar ao fornecedor, Compras > Orçamentos): um orçamento longo
// (36 itens, quebra de página) com código do produto no fornecedor, desconto, frete CIF com transportadora, outras
// despesas, contato, solicitante, setor e observações com acentos; e um orçamento curto na empresa 2 (para o teste
// de empresa não liberada). Gravados pela API (POST /orcamentos_compra), para o histórico ter a inclusão real.
// Tudo fictício. Reexecutável: apaga os orçamentos anteriores marcados pela observação. Precisa da API demo no ar.
const u = require('./util');

const MARCA = 'Cotação para a obra do Condomínio Jardim das Acácias';
const MARCA_FILIAL2 = 'Reposição da loja de Londrina - conferir voltagem na entrega.';
// Marcas só com ASCII para achar os orçamentos de uma geração anterior (a coluna é latin1)
const BUSCA = ['%Jardim das Ac%cias%', 'Reposi%o da loja de Londrina%'];
const FORNECEDOR = 6; // Norte Paraná Distribuidora
const TRANSPORTADORA = 19; // Rápido Exemplo Transportes
const PRODUTOS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 25, 26, 27, 28, 29, 30,
  31, 32, 33, 34, 35, 36, 37, 40];

async function apagarAnteriores() {
  const T = u.T;
  const antigos = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_comp')} WHERE OBSERVACOES LIKE ? OR OBSERVACOES LIKE ?`, BUSCA)).map((l) => l.c);
  if (!antigos.length) return;
  for (const tabela of ['pro_comp', 'par_comp', 'ser_comp']) await u.sql(`DELETE FROM ${T('principal', tabela)} WHERE ORDEM IN (?)`, [antigos]);
  await u.sql(`DELETE FROM ${T('principal', 'observacao_compras')} WHERE ORCAMENTO_ID IN (?)`, [antigos]);
  await u.sql(`DELETE FROM ${T('principal', 'cad_comp')} WHERE CODIGO IN (?)`, [antigos]);
}

// Código do produto no fornecedor (Fornecedores do produto): metade dos itens tem, a outra metade não
async function codigosNoFornecedor() {
  const T = u.T;
  const comCodigo = PRODUTOS.filter((_, i) => i % 2 === 0);
  await u.sql(`DELETE FROM ${T('principal', 'for_prod')} WHERE FORNECEDOR = ? AND COD_PROD LIKE 'NPD-%'`, [FORNECEDOR]);
  const existentes = new Set((await u.sql(`SELECT PRODUTO p FROM ${T('principal', 'for_prod')} WHERE FORNECEDOR = ?`, [FORNECEDOR])).map((l) => l.p));
  const novos = comCodigo.filter((p) => !existentes.has(p));
  await u.inserir('principal', 'for_prod', novos.map((p) => ({ FORNECEDOR, PRODUTO: p, COD_PROD: `NPD-${String(4000 + p * 7).padStart(5, '0')}` })));
  await u.sql(`UPDATE ${T('principal', 'for_prod')} SET COD_PROD = CONCAT('NPD-', LPAD(4000 + PRODUTO * 7, 5, '0'))
    WHERE FORNECEDOR = ? AND PRODUTO IN (?) AND COD_PROD = ''`, [FORNECEDOR, comCodigo]);
}

// Logo fictícia (PNG gerado aqui: um telhado sobre três blocos, em azul petróleo) para a empresa 1 que ainda não tem
// logo, para o cabeçalho dos relatórios e da impressão mostrarem uma logo nos prints
function logoFicticia() {
  const zlib = require('zlib');
  const L = 240; const A = 80;
  const cor = (x, y) => {
    const petroleo = [55, 82, 101]; const claro = [122, 160, 181]; const branco = [255, 255, 255];
    const meio = 40;
    if (y >= 10 && y <= 34 && Math.abs(x - meio) <= (y - 10) * 1.3) return petroleo; // telhado
    if (y >= 38 && y <= 70 && x >= 14 && x <= 66) return ((x - 14) % 18 < 15 && (y - 38) % 11 < 9) ? claro : branco; // blocos
    if (x >= 84 && x <= 228 && ((y >= 24 && y <= 34) || (y >= 44 && y <= 50))) return y < 40 ? petroleo : claro; // barras do nome
    return branco;
  };
  const linhas = Buffer.alloc((L * 3 + 1) * A);
  for (let y = 0; y < A; y++) {
    linhas[y * (L * 3 + 1)] = 0;
    for (let x = 0; x < L; x++) cor(x, y).forEach((v, k) => { linhas[y * (L * 3 + 1) + 1 + x * 3 + k] = v; });
  }
  const crc = (b) => { let c = ~0; for (const v of b) { c ^= v; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return (~c) >>> 0; };
  const bloco = (tipo, dados) => {
    const t = Buffer.concat([Buffer.from(tipo), dados]);
    const tam = Buffer.alloc(4); tam.writeUInt32BE(dados.length);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(t));
    return Buffer.concat([tam, t, c]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(L, 0); ihdr.writeUInt32BE(A, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), bloco('IHDR', ihdr), bloco('IDAT', zlib.deflateSync(linhas)), bloco('IEND', Buffer.alloc(0))]);
}

function corpo({ filial, fornecedor, observacoes, itens, frete, valorFrete, outras, contato, setor, solicitante, entrega }) {
  const total = Math.round((itens.reduce((s, i) => s + i.quantidade * i.unitario - i.desconto, 0) + valorFrete + outras) * 100) / 100;
  const parcelas = 3;
  const valor = Math.floor((total / parcelas) * 100) / 100;
  return {
    filial, fornecedor, comprador: 3, solicitante, setor, centro_custo: 0, status: 0,
    data_recebimento: u.dia(entrega), contato, numero_pedido_fornecedor: '', observacoes,
    tipo_frete: frete, valor_frete: valorFrete, outras_despesas: outras, forma_pagamento: 4,
    primeiro_pgto: 30, intervalo_pgto: 30, tipo_recebimento: 2,
    itens: itens.map((i) => ({ ...i, item_unidade: 1 })),
    parcelas: Array.from({ length: parcelas }, (_, k) => ({
      vencimento: u.dia(30 * (k + 1)),
      valor: k === parcelas - 1 ? Math.round((total - valor * (parcelas - 1)) * 100) / 100 : valor,
    })),
  };
}

async function gerar(ctx) {
  await apagarAnteriores();
  await codigosNoFornecedor();
  await u.sql(`UPDATE ${u.T('principal', 'empresas')} SET LOGOMARCA = ? WHERE FILIAL = 1 AND (LOGOMARCA IS NULL OR LENGTH(LOGOMARCA) = 0)`, [logoFicticia()]);
  const precos = await u.sql(`SELECT CODIGO c, GREATEST(COALESCE(NULLIF(ULT_CUSTO, 0), 12.5), 1.2) p FROM ${u.T('publico', 'cad_prod')} WHERE CODIGO IN (?)`, [PRODUTOS]);
  const preco = new Map(precos.map((l) => [Number(l.c), Number(l.p)]));
  const COMPLEMENTOS = { 9: 'Entregar as barras amarradas', 14: 'Cor do isolamento: azul', 33: 'Com assento termofixo' };

  const longo = corpo({
    filial: 1, fornecedor: FORNECEDOR, setor: 2, solicitante: 2, entrega: 12, frete: 'C', valorFrete: 180, outras: 45.5,
    contato: 'Simone Araújo',
    observacoes: `${MARCA}.\nEntrega no depósito central, de segunda a sexta, das 8h às 17h.\nInformar prazo de entrega e validade da proposta; aceitamos substituição de marca só com aprovação prévia.`,
    itens: PRODUTOS.map((p, i) => ({
      produto: p, quantidade: [10, 24, 6, 50, 12, 3, 100, 8][i % 8] + (i % 3), unitario: Math.round((preco.get(p) || 15) * 0.97 * 100) / 100,
      desconto: i % 5 === 0 ? 5 : 0, complemento: COMPLEMENTOS[p] || '',
    })),
  });
  const curto = corpo({
    filial: 2, fornecedor: 4, setor: 1, solicitante: 0, entrega: 7, frete: 'F', valorFrete: 0, outras: 0, contato: 'Márcio (represent.)',
    observacoes: MARCA_FILIAL2,
    itens: [[14, 6, 289], [15, 10, 46.5], [35, 4, 119.9]].map(([produto, quantidade, unitario]) => ({ produto, quantidade, unitario, desconto: 0, complemento: '' })),
  });

  let qtd = 0;
  for (const [c, transportadora] of [[longo, TRANSPORTADORA], [curto, 0]]) {
    const criado = await u.api('POST', '/orcamentos_compra/', c, { tolerar: true });
    const codigo = u.idDe(criado);
    if (!codigo) continue;
    qtd++;
    if (transportadora) await u.sql(`UPDATE ${u.T('principal', 'cad_comp')} SET TRANSPORTADORA = ? WHERE CODIGO = ?`, [transportadora, codigo]);
    await u.api('PUT', `/orcamentos_compra/${codigo}/dados`, {
      data_recebimento: c.data_recebimento, hora_recebimento: '09:00', info_entrega: transportadora ? 'Doca 2 — agendar pelo telefone' : '',
      observacoes: c.observacoes, observacoes2: '', atualizar_parcelas: false,
    }, { tolerar: true });
  }
  if (ctx && ctx.contagem) ctx.contagem['Orçamentos de compra para a impressão'] = qtd;
  return qtd;
}

module.exports = { gerar };

// node demo/dados/compras_impressao.js   (com a API demo no ar; DEMO_API=http://localhost:PORTA para outra porta)
if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const qtd = await gerar();
    console.log(`compras_impressao: ${qtd} orçamentos gerados`);
    if (u.falhas.length) u.falhas.forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch((e) => { console.error(e); process.exit(1); });
}
