// Financeiro > Cartões corporativos (dados fictícios para os prints da wiki e os testes de tela):
//   - dois emissores fictícios (Banco Exemplo e Cooperativa Exemplo) e dois tipos de pagamento ligados aos cartões;
//   - Visa Empresarial (empresa 1, fecha dia 3 e vence dia 10, só avisa acima do limite): titular Demonstração e adicional
//     Rafael (limite próprio); Mastercard Viagens (fecha 25, vence 5, comprovante obrigatório, bloqueia acima do limite):
//     titular Patrícia, com aprovação por alçada pela fatura;
//   - compras à vista e parceladas pela API (uma com comprovante), uma parcelada na fatura anterior;
//   - a fatura anterior do Visa fechada (título agrupado com rateio por plano) e paga em parte: o saldo foi para a fatura
//     aberta, com juros do rotativo e IOF lançados nela, uma tarifa e um estorno;
//   - um título do contas a pagar lançado "pelo desktop" com o tipo de pagamento do Visa, trazido como compra (captura);
//   - a conferência da fatura aberta pelo arquivo do banco (OFX de cartão, CCSTMTRS): conferidas, só no arquivo
//     (anuidade e uma compra que ninguém lançou) e só no sistema.
// O arquivo de exemplo para conferir na mão fica em demo/fatura_cartao_exemplo.ofx e demo/fatura_cartao_exemplo.csv.
// Rafael (3) tem 1035.01 e 1035.06 sem a 1035.10: vê e lança só as compras dele.
const u = require('./util');

const centavos = (v) => Math.round(v * 100) / 100;

async function clonarFornecedor(base, campos) {
  const T = u.T;
  const [existe] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_forn')} WHERE RAZAO_SOCIAL = ?`, [campos.RAZAO_SOCIAL]);
  if (existe) return existe.CODIGO;
  const cols = (await u.sql(`SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'cad_forn' AND EXTRA NOT LIKE '%auto_increment%'`, [`${u.PREFIXO}_publico`])).map((x) => x.c);
  const valores = cols.map((c) => (campos[c] !== undefined ? '?' : `\`${c}\``));
  const params = cols.filter((c) => campos[c] !== undefined).map((c) => campos[c]);
  const r = await u.sql(`INSERT INTO ${T('publico', 'cad_forn')} (${cols.map((c) => `\`${c}\``).join(', ')}) SELECT ${valores.join(', ')} FROM ${T('publico', 'cad_forn')} WHERE CODIGO = ?`, [...params, base]);
  return r.insertId;
}

/** OFX de fatura de cartão (CREDITCARDMSGSRSV1/CCSTMTRS): compras negativas (débito) e créditos positivos. */
function ofxCartao(final, linhas) {
  const d = (iso) => iso.replace(/-/g, '');
  const trn = linhas.map((l, i) => `<STMTTRN>
<TRNTYPE>${l.valor > 0 ? 'DEBIT' : 'CREDIT'}
<DTPOSTED>${d(l.data)}120000[-3:BRT]
<TRNAMT>${(-l.valor).toFixed(2)}
<FITID>FAT${final}${String(i + 1).padStart(4, '0')}
<MEMO>${l.descricao}
</STMTTRN>`).join('\n');
  const datas = linhas.map((l) => l.data).sort();
  return `OFXHEADER:100
DATA:OFXSGML
VERSION:102
SECURITY:NONE
ENCODING:USASCII
CHARSET:1252
COMPRESSION:NONE
OLDFILEUID:NONE
NEWFILEUID:NONE

<OFX>
<SIGNONMSGSRSV1><SONRS><STATUS><CODE>0<SEVERITY>INFO</STATUS><DTSERVER>${d(datas[datas.length - 1])}<LANGUAGE>POR</SONRS></SIGNONMSGSRSV1>
<CREDITCARDMSGSRSV1>
<CCSTMTTRNRS>
<TRNUID>1
<STATUS><CODE>0<SEVERITY>INFO</STATUS>
<CCSTMTRS>
<CURDEF>BRL
<CCACCTFROM><ACCTID>0000${final}</CCACCTFROM>
<BANKTRANLIST>
<DTSTART>${d(datas[0])}
<DTEND>${d(datas[datas.length - 1])}
${trn}
</BANKTRANLIST>
<LEDGERBAL><BALAMT>-${linhas.reduce((s, l) => s + l.valor, 0).toFixed(2)}<DTASOF>${d(datas[datas.length - 1])}</LEDGERBAL>
</CCSTMTRS>
</CCSTMTTRNRS>
</CREDITCARDMSGSRSV1>
</OFX>
`;
}

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('financeiro', 'cartao_corporativo'))) {
    ctx.avisos.push('Cartões corporativos: banco sem as tabelas (rode scripts_banco/script_cartao_corporativo.sql antes).');
    return;
  }

  // Emissores e tipos de pagamento ligados aos cartões
  const banco = await clonarFornecedor(31, { RAZAO_SOCIAL: 'Banco Exemplo S.A.', NOME_FANTASIA: 'Banco Exemplo', CNPJ: u.cnpj() });
  const coop = await clonarFornecedor(31, { RAZAO_SOCIAL: 'Cooperativa de Crédito Exemplo', NOME_FANTASIA: 'Coop Exemplo', CNPJ: u.cnpj() });
  const tipo = async (nome) => {
    const [t] = await u.sql(`SELECT CODIGO FROM ${T('financeiro', 'tip_rece')} WHERE NOME = ?`, [nome]);
    if (t) return t.CODIGO;
    const r = await u.sql(`INSERT INTO ${T('financeiro', 'tip_rece')} (FILIAL, NOME, ATIVO, INSTRUCOES_JUROS, CONFIGURACAO, DATA_CADASTRO) VALUES (1, ?, 'S', '', '', ?)`, [nome, u.dia(-120)]);
    return r.insertId;
  };
  const tipoVisa = await tipo('Cartão corporativo Visa');
  const tipoMaster = await tipo('Cartão corporativo Mastercard');

  // Rafael: consulta e lança as próprias compras (sem 1035.10)
  for (const p of ['1035.01', '1035.06']) await u.sql(`INSERT IGNORE INTO ${T('principal', 'permissoes')} (VENDEDOR, OPCOES) VALUES (3, ?)`, [p]);

  const visa = u.idDe(await u.api('POST', '/cartao_corporativo/', {
    filial: 1, descricao: 'Visa Empresarial', emissor: banco, final: '4821', bandeira: 'Visa', limite: 15000, dia_fechamento: 3, dia_vencimento: 10,
    conta: 4, tipo_pagamento: tipoVisa, plano_compras: 26, centro_custo: 0, plano_juros: 37, plano_iof: 36, plano_multa: 37, plano_tarifa: 36,
    comprovante_obrigatorio: 'N', limite_acao: 'A', data_inicio: u.dia(-75), ativo: 'S', observacao: 'Cartão das despesas do dia a dia da loja.',
    portadores: [{ colaborador: 1, titular: 'S', final: '4821', limite: 0 }, { colaborador: 3, titular: 'N', final: '7710', limite: 3000 }],
  }));
  const master = u.idDe(await u.api('POST', '/cartao_corporativo/', {
    filial: 1, descricao: 'Mastercard Viagens', emissor: coop, final: '3390', bandeira: 'Mastercard', limite: 8000, dia_fechamento: 25, dia_vencimento: 5,
    conta: 5, tipo_pagamento: tipoMaster, plano_compras: 29, plano_juros: 37, plano_iof: 36, plano_multa: 37, plano_tarifa: 36,
    comprovante_obrigatorio: 'S', limite_acao: 'B', aprovacao_alcada: 'F', data_inicio: u.dia(-75), ativo: 'S',
    portadores: [{ colaborador: 7, titular: 'S', final: '3390', limite: 5000 }],
  }));
  // Alteração (histórico de alterações com mudança real): limite do Visa aumentado
  const cartaoVisa = await u.api('GET', `/cartao_corporativo/${visa}`);
  await u.api('PUT', `/cartao_corporativo/${visa}`, { ...cartaoVisa, limite: 18000, portadores: cartaoVisa.portadores });
  const portadores = Object.fromEntries(cartaoVisa.portadores.map((p) => [p.colaborador, p.id]));
  const masterDados = await u.api('GET', `/cartao_corporativo/${master}`);
  const patricia = masterDados.portadores[0].id;

  // Data na fatura anterior do Visa: o dia seguinte ao fechamento de dois meses atrás + alguns dias
  const compra = (corpo) => u.api('POST', '/cartao_corporativo/compras', corpo);
  const anteriores = [
    { cartao: visa, portador: portadores[1], data: u.dia(-38), fornecedor: 24, descricao: 'Combustível da entrega (S10)', valor: 412.9, parcelas: 1, plano: 29 },
    { cartao: visa, portador: portadores[3], data: u.dia(-34), fornecedor: 25, descricao: 'Panfletos da promoção de novembro', valor: 960, parcelas: 3, plano: 33 },
    { cartao: visa, portador: portadores[1], data: u.dia(-30), fornecedor: 23, descricao: 'Plano de internet do depósito', valor: 189.9, parcelas: 1, plano: 24 },
    { cartao: visa, portador: portadores[3], data: u.dia(-27), fornecedor: 29, descricao: 'Material de limpeza e copa', valor: 236.45, parcelas: 1, plano: 26 },
  ];
  const feitas = [];
  for (const c of anteriores) feitas.push(await compra(c));
  const faturaAnterior = feitas[0].parcelas[0].fatura;

  // Comprovante (PDF fictício mínimo) numa compra
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n').toString('base64');
  await u.api('POST', `/cartao_corporativo/compras/${feitas[1].id}/comprovantes`, { nome: 'nota-grafica-panfletos.pdf', conteudo: pdf });

  // Fecha a fatura anterior (pode ser antes do fechamento: o demo não depende do dia) e paga em parte
  const fechada = await u.api('POST', `/cartao_corporativo/faturas/${faturaAnterior}/fechar`, {});
  const total = Number(fechada.total);
  const pagoParcial = centavos(Math.round(total * 0.6));
  await u.api('POST', `/cartao_corporativo/faturas/${faturaAnterior}/pagar`, { conta: 4, data: fechada.vencimento > u.dia(0) ? u.dia(0) : fechada.vencimento, valor: pagoParcial, historico: 'Pagamento parcial da fatura do Visa Empresarial' });

  // Compras da fatura aberta (uma do Rafael parcelada em 2x, uma acima do limite do portador só avisa)
  const atuais = [
    { cartao: visa, portador: portadores[1], data: u.dia(-6), fornecedor: 24, descricao: 'Combustível da visita às obras', valor: 287.6, parcelas: 1, plano: 29 },
    { cartao: visa, portador: portadores[3], data: u.dia(-5), fornecedor: 26, descricao: 'Caixas de papelão para entrega', valor: 540, parcelas: 2, plano: 26 },
    { cartao: visa, portador: portadores[1], data: u.dia(-3), fornecedor: 22, descricao: 'Conta de energia do depósito (débito no cartão)', valor: 318.2, parcelas: 1, plano: 23 },
    { cartao: master, portador: patricia, data: u.dia(-8), fornecedor: 24, descricao: 'Hospedagem na visita a Londrina', valor: 680, parcelas: 1, plano: 29 },
    { cartao: master, portador: patricia, data: u.dia(-4), fornecedor: 27, descricao: 'Passagens de ônibus da equipe', valor: 214.5, parcelas: 1, plano: 29 },
  ];
  const novas = [];
  for (const c of atuais) novas.push(await compra(c));
  const faturaAberta = novas[0].parcelas[0].fatura;
  await u.api('POST', `/cartao_corporativo/compras/${novas[3].id}/comprovantes`, { nome: 'recibo-hotel.pdf', conteudo: pdf });

  // Encargos digitados da fatura do banco (juros do rotativo e IOF pelo saldo pago em parte), tarifa e estorno
  const lancar = (corpo) => u.api('POST', `/cartao_corporativo/faturas/${faturaAberta}/itens`, corpo);
  await lancar({ tipo: 'encargo', encargo: 'juros', valor: 38.74, data: u.dia(-2), descricao: 'Juros do rotativo' });
  await lancar({ tipo: 'encargo', encargo: 'iof', valor: 4.12, data: u.dia(-2), descricao: 'IOF do rotativo' });
  await lancar({ tipo: 'estorno', valor: 45, data: u.dia(-1), descricao: 'Estorno parcial - material de limpeza devolvido', plano: 26 });

  // Título lançado no contas a pagar "pelo desktop" com o tipo de pagamento do Visa: vira compra do cartão (captura)
  const [ja] = await u.sql(`SELECT CODIGO FROM ${T('financeiro', 'ct_pagar')} WHERE DOCUMENTO = 'NF 8812' AND TIPO_PAGAMENTO = ?`, [tipoVisa]);
  if (!ja) {
    await u.sql(`INSERT INTO ${T('financeiro', 'ct_pagar')} (FILIAL, DOCUMENTO, FORNECEDOR, VALOR, VENCIMENTO, HISTORICO, CENTRO_CUSTO, DEPART, DATA_LANCAMENTO, PARCELA,
      TIPO_PAGAMENTO, COMPETENCIA, PROVISAO) VALUES (1, 'NF 8812', 14, 129.8, ?, 'Ferragens para a vitrine (lancado no desktop com o cartao Visa)', 26, 0, ?, 1, ?, ?, 'N')`,
    [u.dia(20), u.dia(-2), tipoVisa, `${u.dia(-2).slice(5, 7)}/${u.dia(-2).slice(0, 4)}`]);
  }
  await u.api('POST', '/cartao_corporativo/capturar', { cartao: visa });

  // Conferência da fatura aberta: o arquivo traz as compras do Visa (uma com 1 dia de diferença), os encargos, o
  // estorno, a anuidade e uma compra que ninguém lançou; não traz a conta de energia (só no sistema)
  const fatura = await u.api('GET', `/cartao_corporativo/faturas/${faturaAberta}`);
  const linhas = [];
  for (const i of fatura.itens) {
    if (/energia/i.test(i.descricao)) continue;
    const mais1 = /papel/i.test(i.descricao) ? 1 : 0;
    const d = new Date(`${i.data}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + mais1);
    linhas.push({ data: d.toISOString().slice(0, 10), valor: i.valor, descricao: String(i.loja || i.descricao).toUpperCase().slice(0, 30) });
  }
  linhas.push({ data: u.dia(-1), valor: 32.9, descricao: 'ANUIDADE DIFERENCIADA 1/12' });
  linhas.push({ data: u.dia(-2), valor: 59.9, descricao: 'APP STREAMING MUSICA' });
  linhas.push({ data: fatura.inicio, valor: -pagoParcial, descricao: 'PAGAMENTO EFETUADO' });
  const ofx = ofxCartao('4821', linhas);
  await u.api('POST', `/cartao_corporativo/faturas/${faturaAberta}/conferencia`, { nome: 'fatura-visa-4821.ofx', conteudo: Buffer.from(ofx, 'latin1').toString('base64') });
  // A anuidade é lançada direto pela conferência
  const conf = await u.api('GET', `/cartao_corporativo/faturas/${faturaAberta}/conferencia`);
  const anuidade = conf.so_arquivo.find((l) => /ANUIDADE/.test(l.descricao));
  if (anuidade) await u.api('POST', `/cartao_corporativo/faturas/${faturaAberta}/conferencia/lancar`, { lancamentos: [{ linha: anuidade.id, tipo: 'tarifa', descricao: 'Anuidade 1/12' }] });

  ctx.contagem['Cartões corporativos'] = 2;
  ctx.contagem['Compras no cartão'] = feitas.length + novas.length + 1;
}

module.exports = { gerar, ofxCartao };
