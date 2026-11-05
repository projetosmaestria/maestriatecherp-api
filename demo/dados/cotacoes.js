// Cotações de compra (Compras > Cotações): cotações fictícias em várias situações para os prints e os testes —
// aberta com respostas parciais (uma resposta com IPI, desconto e prazos, uma recusa e o link do fornecedor 8 enviado pelo
// WhatsApp e respondido pela página pública quando LINK_PUBLICO_CHAVE_FRONT está no ambiente),
// pronta para gerar (todos responderam, menores preços marcados), aprovada com os orçamentos gerados, cancelada,
// com o prazo para resposta vencido e uma da empresa 3 (para o teste de empresa não liberada). Também cria
// solicitações de compra aguardando (para "Trazer solicitações pendentes"), dá a permissão 029 (e 027.02) à
// colaboradora 2 (Carla, empresas 1 e 2) e completa e-mail/celular fictícios dos fornecedores usados.
// Gravado pela API (POST /cotacoes_compra e ações), para o histórico ter as alterações reais.
// Reexecutável: apaga as cotações anteriores marcadas pela observação interna e os orçamentos gerados por elas.
const u = require('./util');

const MARCAS = [
  'Reposição de cimento e argamassa para as obras de novembro',
  'Materiais hidráulicos do Residencial Bela Vista',
  'Compra mensal de tintas da loja',
  'Elétrica da reforma do galpão (cancelada)',
  'Ferragens e fixação para estoque',
  'Abastecimento da filial Distribuidora',
];
const PERMISSOES_CARLA = ['029.01', '029.02', '029.03', '029.04', '029.05', '027.01', '027.02'];
// Fornecedores fictícios usados (e-mail e celular completados quando faltam)
const FORNECEDORES = [1, 2, 3, 4, 5, 6, 7, 8, 11];

async function apagarAnteriores() {
  const T = u.T;
  const antigas = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_cota')} WHERE OBSERVACOES IN (?)`, [MARCAS])).map((l) => l.c);
  if (!antigas.length) return;
  const orcamentos = (await u.sql(`SELECT ORCAMENTO o FROM ${T('principal', 'for_cota')} WHERE COTACAO IN (?) AND ORCAMENTO > 0`, [antigas])).map((l) => l.o);
  if (orcamentos.length) {
    for (const t of ['pro_comp', 'par_comp', 'ser_comp']) await u.sql(`DELETE FROM ${T('principal', t)} WHERE ORDEM IN (?)`, [orcamentos]);
    await u.sql(`DELETE FROM ${T('principal', 'cad_comp')} WHERE CODIGO IN (?)`, [orcamentos]);
  }
  await u.sql(`DELETE FROM ${T('principal', 'cotacao_link_acesso')} WHERE RESPOSTA_ID IN (SELECT r.ID FROM ${T('principal', 'cotacao_fornecedor_resposta')} r WHERE r.COTACAO IN (?))`, [antigas]);
  for (const t of ['cotacao_fornecedor_resposta', 'cotacao_resposta_item', 'cotacao_complemento', 'valor_cota', 'for_cota', 'pro_cota', 'ser_cota']) {
    await u.sql(`DELETE FROM ${T('principal', t)} WHERE COTACAO IN (?)`, [antigas]);
  }
  await u.sql(`DELETE FROM ${T('principal', 'solic_compra')} WHERE LIG_ID_COTACAO IN (?) OR CAST(OBSERVACAO AS CHAR) LIKE 'Demo cota%'`, [antigas]);
  await u.sql(`DELETE FROM ${T('principal', 'cad_cota')} WHERE CODIGO IN (?)`, [antigas]);
}

async function prepararCadastros() {
  const T = u.T;
  for (const p of PERMISSOES_CARLA) await u.sql(`INSERT IGNORE INTO ${T('principal', 'permissoes')} (VENDEDOR, OPCOES) VALUES (2, ?)`, [p]);
  const forn = await u.sql(`SELECT CODIGO c, NOME_FANTASIA n, email e, CELULAR cel FROM ${T('publico', 'cad_forn')} WHERE CODIGO IN (?)`, [FORNECEDORES]);
  for (const f of forn) {
    const sets = [];
    const vals = [];
    if (!String(f.e || '').trim()) { sets.push('email = ?'); vals.push(u.emailDe(f.n || `fornecedor ${f.c}`)); }
    if (String(f.cel || '').replace(/\D/g, '').length < 10) { sets.push('CELULAR = ?'); vals.push(u.celular()); }
    if (sets.length) await u.sql(`UPDATE ${T('publico', 'cad_forn')} SET ${sets.join(', ')} WHERE CODIGO = ?`, [...vals, f.c]);
  }
  // Solicitações de compra aguardando na empresa 1 (duas vão para a cotação aberta, as outras ficam pendentes)
  const solicitacoes = [[1, 40, 3], [2, 25, 4], [9, 30, 2], [12, 6, 5], [20, 10, 3]];
  const ids = [];
  for (const [produto, quantidade, solicitante] of solicitacoes) {
    const r = await u.sql(`INSERT INTO ${T('principal', 'solic_compra')} (DATA, FILIAL, SOLICITANTE, PRODUTO, QUANTIDADE, OBSERVACAO, SITUACAO, GERACAO, DATA_EXPEC_RECEB)
      VALUES (?, 1, ?, ?, ?, CONVERT(? USING latin1), 'W', 'M', ?)`, [u.dia(-3), solicitante, produto, quantidade, `Demo cotação: reposição do estoque mínimo`, u.dia(15)]);
    ids.push(r.insertId);
  }
  return ids;
}

const prazo = (dias) => `${u.dia(dias)} 17:00`;

async function criar({ filial = 1, setor = 2, centro = 2, observacoes, mensagem, itens, fornecedores, dias = 4 }) {
  const r = await u.api('POST', '/cotacoes_compra/', {
    filial, comprador: 2, setor, centro_custo: centro, prazo_resposta: prazo(dias), mensagem_fornecedor: mensagem, observacoes,
    itens, fornecedores: fornecedores.map((f) => ({ fornecedor: f })),
  });
  return u.idDe(r);
}

const resposta = (cot, forn, corpo) => u.api('PUT', `/cotacoes_compra/${cot}/respostas/${forn}`, corpo);

/**
 * Link do fornecedor na cotação aberta: Pisoforte (8) recebe o link pelo WhatsApp e, com LINK_PUBLICO_CHAVE_FRONT no
 * ambiente (a mesma da API demo), responde pela página pública como o front faria — o mapa mostra "respondeu pelo
 * link". O código do link não fica guardado (só o hash): para o print da página do fornecedor, gere o link na tela da
 * cotação (Gerar novo link) com o front demo configurado (LINK_PUBLICO_CHAVE e LINK_PUBLICO_CHAVE_FRONT).
 */
async function linksDemo(cot) {
  const g = await u.api('POST', `/cotacoes_compra/${cot}/link/8`, {}, { tolerar: true });
  if (!g) return;
  await u.api('POST', `/cotacoes_compra/${cot}/link/8/envio`, { canal: 'W', para: g.fornecedor && g.fornecedor.celular }, { tolerar: true });
  const chave = process.env.LINK_PUBLICO_CHAVE_FRONT;
  if (!chave || !g.link) return;
  const publica = async (rota, corpo) => {
    const r = await fetch(`${u.API}/cotacao_publica/${rota}`, {
      method: 'POST', body: JSON.stringify({ token: g.link.codigo, ...corpo }),
      headers: { 'Content-Type': 'application/json', 'x-chave-front': chave, 'x-ip-visitante': '203.0.113.10', 'x-navegador-visitante': 'Demonstração (celular)' },
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) u.falhas.push(`cotacao_publica/${rota} -> ${r.status}: ${JSON.stringify(j).slice(0, 200)}`);
    return j;
  };
  const d = await publica('abrir', {});
  if (!d || !Array.isArray(d.itens)) return;
  const precos = [37.9, 63.4, 115.5, 12.8, null];
  await publica('enviar', {
    resposta: {
      contato_nome: 'Patrícia Lima', contato_telefone: '(44) 99877-1020', contato_email: 'patricia.lima@exemplo.com.br', prazos_dias: '28/56',
      tipo_frete: 'C', prazo_entrega_dias: 4, validade_proposta: u.dia(15), observacao: 'Entrega em caminhão com munck. Preços para pagamento no boleto.',
      itens: d.itens.map((i, n) => (precos[n] ? { item: i.item, preco: precos[n], perc_ipi: n === 1 ? 5 : 0, marca: n === 0 ? 'Votoran' : '' } : { item: i.item, disponivel: 'N' })),
    },
  });
}

async function gerar(ctx) {
  await apagarAnteriores();
  const solic = await prepararCadastros();
  let qtd = 0;

  // 1. Aberta com respostas parciais
  const a = await criar({
    observacoes: MARCAS[0], mensagem: 'Entrega no depósito central, de segunda a sexta, das 8h às 17h. Informe a validade da proposta.',
    itens: [
      { produto: 1, quantidade: 40, solicitacao: solic[0] }, { produto: 2, quantidade: 25, solicitacao: solic[1] },
      { produto: 3, quantidade: 12 }, { produto: 4, quantidade: 30 }, { produto: 5, quantidade: 20, data_previsao: u.dia(12) },
    ],
    fornecedores: [1, 6, 7, 8],
  });
  await resposta(a, 1, {
    contato_nome: 'Paula Ribeiro', prazos_dias: '30/60/90', tipo_frete: 'C', validade_proposta: u.dia(20), prazo_entrega_dias: 5, observacao: 'Preços válidos para pagamento no boleto.',
    itens: [{ produto: 1, preco: 39.9, desconto: 0.5, codigo_fornecedor: 'F01-1001' }, { produto: 2, preco: 64.5, perc_ipi: 5, marca: 'Quartzolit' },
      { produto: 3, preco: 112.8, perc_ipi: 5 }, { produto: 4, disponivel: 'N' }, { produto: 5, preco: 149.9, prazo_entrega_dias: 8 }],
  });
  await resposta(a, 6, {
    contato_nome: 'Marcos (televendas)', prazos_dias: '28', tipo_frete: 'F', valor_frete: 120, prazo_entrega_dias: 3,
    itens: [{ produto: 1, preco: 41.2 }, { produto: 2, preco: 62.9 }, { produto: 3, preco: 118 }, { produto: 4, preco: 132.4 }],
  });
  await resposta(a, 7, { contato_nome: 'Sandra', recusou: true, motivo_recusa: 'Sem estoque destes itens até o fim do mês.' });
  await linksDemo(a);
  qtd++;

  // 2. Pronta para gerar: todos responderam, menores preços marcados
  const b = await criar({
    observacoes: MARCAS[1], mensagem: 'Cotar com entrega na obra (Rua das Acácias, 120).',
    itens: [{ produto: 9, quantidade: 30 }, { produto: 10, quantidade: 18 }, { produto: 11, quantidade: 60 }, { produto: 12, quantidade: 8 }],
    fornecedores: [2, 5, 11],
  });
  await resposta(b, 2, { contato_nome: 'Rui Hidrotec', prazos_dias: '30/60', tipo_frete: 'C', validade_proposta: u.dia(15), prazo_entrega_dias: 4,
    itens: [{ produto: 9, preco: 98.5 }, { produto: 10, preco: 99.9 }, { produto: 11, preco: 2.35, desconto: 0.1 }, { produto: 12, preco: 176 }] });
  await resposta(b, 5, { contato_nome: 'Ana', prazos_dias: '45', tipo_frete: 'F', valor_frete: 85,
    itens: [{ produto: 9, preco: 96.9, perc_ipi: 3.25 }, { produto: 10, preco: 104.5 }, { produto: 11, preco: 2.1 }, { produto: 12, preco: 181.3 }] });
  await resposta(b, 11, { contato_nome: 'Fixapro vendas', prazos_dias: '0', tipo_frete: 'C',
    itens: [{ produto: 9, preco: 101 }, { produto: 10, disponivel: 'N' }, { produto: 11, preco: 2.25 }, { produto: 12, preco: 169.9 }] });
  await u.api('POST', `/cotacoes_compra/${b}/marcar_menores`, {});
  qtd++;

  // 3. Aprovada: menores preços marcados e orçamentos gerados
  const c = await criar({
    observacoes: MARCAS[2], mensagem: 'Tintas para a loja. Informar o prazo de entrega de cada cor.',
    itens: [{ produto: 20, quantidade: 12 }, { produto: 25, quantidade: 24 }],
    fornecedores: [3, 4],
  });
  await resposta(c, 3, { contato_nome: 'Juliana Aurora', prazos_dias: '30/60', tipo_frete: 'C', prazo_entrega_dias: 6,
    itens: [{ produto: 20, preco: 189.9, marca: 'Aurora' }, { produto: 25, preco: 72.4 }] });
  await resposta(c, 4, { contato_nome: 'Márcio', prazos_dias: '28', tipo_frete: 'F', valor_frete: 60,
    itens: [{ produto: 20, preco: 199 }, { produto: 25, preco: 69.9 }] });
  await u.api('POST', `/cotacoes_compra/${c}/marcar_menores`, {});
  await u.api('POST', `/cotacoes_compra/${c}/gerar_orcamentos`, { tipo_recebimento: 2 });
  qtd++;

  // 4. Cancelada
  const d = await criar({ observacoes: MARCAS[3], mensagem: '', itens: [{ produto: 14, quantidade: 6 }, { produto: 15, quantidade: 10 }], fornecedores: [4, 8] });
  await u.api('POST', `/cotacoes_compra/${d}/cancelar`, { motivo: 'Reforma adiada para o próximo ano.' });
  qtd++;

  // 5. Prazo vencido com fornecedor sem resposta (o prazo passado é gravado direto: a API só aceita prazo futuro)
  const e = await criar({ observacoes: MARCAS[4], mensagem: 'Pedido para reposição do estoque.', itens: [{ produto: 16, quantidade: 100 }, { produto: 17, quantidade: 50 }], fornecedores: [5, 11] });
  await resposta(e, 5, { contato_nome: 'Ana', prazos_dias: '30', itens: [{ produto: 16, preco: 0.85 }, { produto: 17, preco: 1.4 }] });
  await u.sql(`UPDATE ${u.T('principal', 'cotacao_complemento')} SET PRAZO_RESPOSTA = ? WHERE COTACAO = ?`, [`${u.dia(-2)} 17:00:00`, e]);
  qtd++;

  // 6. Empresa 3 (não liberada para a Carla: abre com 404 para ela)
  await criar({ filial: 3, observacoes: MARCAS[5], mensagem: '', itens: [{ produto: 1, quantidade: 200 }], fornecedores: [1, 6] });
  qtd++;

  if (ctx && ctx.contagem) ctx.contagem['Cotações de compra'] = qtd;
  return qtd;
}

module.exports = { gerar, linksDemo };

// node demo/dados/cotacoes.js   (com a API demo no ar; DEMO_API=http://localhost:PORTA para outra porta)
if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const qtd = await gerar();
    console.log(`cotacoes: ${qtd} cotações geradas`);
    if (u.falhas.length) u.falhas.forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch((e) => { console.error(e); process.exit(1); });
}
