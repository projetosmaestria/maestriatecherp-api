// Teste de ponta a ponta da integração AnyMarket no demo: API demo + AnyMarket simulada (demo/anymarket_simulado.js,
// porta 3104), nada sai da máquina.
// Pré-requisito: a API demo e o simulador no ar e o gerador já rodado (node demo/dados/anymarket.js --limpar).
// Pedidos: cria pedidos no simulador (pago e aguardando pagamento), importa pela API (feed), confere o cad_orca e o feed
// confirmado, paga o pendente, cancela o pago na AnyMarket, importa de novo (aprova e cancela no SAX) e confere que
// importar outra vez não duplica.
// Fila: estoque e preço dos ligados (conferir + enviar) chegam ao simulador; SKU recusado fica na fila com o erro.
// Retorno: pedido faturado no SAX (nota e rastreio fictícios) recebe INVOICED só com a NF-e autorizada, depois
// PAID_WAITING_DELIVERY com o rastreio e CONCLUDED com a entrega; pedido cancelado pela tela de Vendas fica CANCELED na
// AnyMarket; o pedido cancelado pela própria AnyMarket não recebe o cancelamento de volta; enviar de novo não repete nada.
// Vínculos (Mais ações > AnyMarket): ler, 422 do código de outro produto, gravar com histórico e "enviar agora".
// Catálogo (etapa 2): produtos e grade criados pelo gerador com marca, categoria, SKU (id gravado no SAX) e fotos por URL
// (a URL abre a foto na API); enviar de novo não cria nada (atualiza o cadastro); foto nova vai e a removida sai;
// consulta dos produtos da AnyMarket com o produto do SAX ligado; ligar um produto que já está na AnyMarket (sugestão
// pelo código, 422 do código de outro produto) e o preço dele passa a ir.
// Full (etapa 3): o pedido Full do Mercado Livre é faturado sozinho pelo serviço de faturar pedido (modo integração): com a
// nota do marketplace (número, chave e XML do invoiceLink, nota autorizada, sem voltar à AnyMarket); com o XML indisponível
// fica "XML pendente"; sem a chave, a nota da série é emitida e a transmissão falha no demo (pendência); o da Shopee fica com
// "faturar manualmente"; "Faturar agora" (reprocessar) não faz nota em dobro e fatura o Full antigo.
// Tempo real (etapa 4): com as notificações ativadas pela API (regra PUSH no simulador, API com API_URL_PUBLICA na própria
// máquina), o pedido criado e depois cancelado na AnyMarket entra e é cancelado no SAX sem "Sincronizar"; código errado
// no cabeçalho 401; desativar apaga a regra.
// Rodar: DEMO_API=http://localhost:3043 node demo/testar_anymarket.js (a API com API_URL_PUBLICA=http://127.0.0.1:3043)
const u = require('./dados/util');
const { SKU } = require('./dados/anymarket');

const URL_ANYMARKET = `http://127.0.0.1:${process.env.PORTA_ANYMARKET || 3104}`;
const MARCA_NOTA = 'ANYMARKET-DEMO';
const simular = async (rota, corpo) => (await fetch(`${URL_ANYMARKET}${rota}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) })).json();
const estado = async () => (await fetch(`${URL_ANYMARKET}/_simulador/estado`)).json();
let falhas = 0;
function conferir(nome, ok, detalhe = '') {
  console.log(`${ok ? 'ok  ' : 'FALHA'} ${nome}${ok ? '' : ` — ${detalhe}`}`);
  if (!ok) falhas += 1;
}

async function produtosLigados(T) {
  return u.sql(`SELECT i.PRODUTO_ID p, TRIM(i.ANYMARKET_ID) sku, TRIM(c.DESCRICAO) d FROM ${T('publico', 'produto_anymarket_ids')} i
    JOIN ${T('publico', 'cad_prod')} c ON c.CODIGO = i.PRODUTO_ID WHERE i.EMPRESA_ID = 1 AND i.TIPO_CODIGO = 'SKU' AND i.ANYMARKET_ID LIKE 'AM-%'
     AND i.ANYMARKET_ID <> 'AM-990001' AND EXISTS (SELECT 1 FROM ${T('publico', 'produto_anymarket_ids')} x WHERE x.PRODUTO_ID = i.PRODUTO_ID AND x.EMPRESA_ID = 1
     AND x.TIPO_CODIGO = 'ID') ORDER BY i.PRODUTO_ID`);
}

async function faturar(T, pedido, { numero, rastreio = '' }) {
  const [o] = await u.sql(`SELECT CODIGO, FILIAL, CLIENTE, TRANSACAO, TOTAL_GERAL, VENDEDOR FROM ${T('principal', 'cad_orca')} WHERE CODIGO = ?`, [pedido]);
  const [serie] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'series')} ORDER BY CODIGO LIMIT 1`).catch(() => [{ c: 1 }]);
  await u.sql(`UPDATE ${T('principal', 'pro_orca')} SET QTDE_FATURADA = QUANTIDADE WHERE ORCAMENTO = ?`, [pedido]);
  await u.sql(`UPDATE ${T('principal', 'cad_orca')} SET SITUACAO = 'FI' WHERE CODIGO = ?`, [pedido]);
  const hoje = new Date().toISOString().slice(0, 10);
  const nota = await u.inserir('principal', 'cad_nf', [{
    FILIAL: o.FILIAL, SERIE: serie ? serie.c : 1, NUMERO_NF: numero, PEDIDO: pedido, TRANSACAO: o.TRANSACAO || 0, CLI_FOR: 'C', CODIGO_CLI_FOR: o.CLIENTE,
    DATA_EMISSAO: hoje, SITUACAO_NFE: 'N', CANCELADA: 'N', TOTAL_NF: o.TOTAL_GERAL, TRANSPORTADORA: 0, NUMERO_CLI_FOR: MARCA_NOTA, VEND1: o.VENDEDOR,
    CHAVE_NFE: `4126120000000000000055001${String(numero).padStart(9, '0')}1`.padEnd(44, '0'),
  }]);
  let id = null;
  if (rastreio) id = await u.inserir('principal', 'codigo_rastreamento', [{ COD_ORCAMENTO: pedido, COD_NF: nota, COD_RASTREIO: rastreio, DATA_COLETA: `${hoje} 08:00:00`, DATA_CADASTRO: `${hoje} 08:00:00`, OBSERVACOES: '' }]);
  return { nota, rastreio: id };
}

const pedidoDe = async (T, id) => (await u.sql(`SELECT p.SITUACAO s, p.PEDIDO_ID id, IFNULL(p.PENDENCIA, '') pend, o.SITUACAO so, p.RETORNO_STATUS rs, p.RETORNO_NOTA_ID rn,
    p.RETORNO_RASTREIO rr, p.FEED_TOKEN feed FROM ${T('principal', 'pedido_anymarket')} p LEFT JOIN ${T('principal', 'cad_orca')} o ON o.CODIGO = p.PEDIDO_ID
    WHERE p.EMPRESA_ID = 1 AND p.ANYMARKET_ID = ?`, [id]))[0];
const statusNa = (am, id) => (am.pedidos.find((x) => x.id === Number(id)) || {}).status;
const item = (l, quantidade, preco) => ({ partnerId: l.sku, titulo: l.d, quantidade, preco });

async function pedidos(T, ligados) {
  const pago = await simular('/_simulador/pedido', { marketPlace: 'MERCADO_LIVRE', itens: [item(ligados[0], 1, 89.9)] });
  const pendente = await simular('/_simulador/pedido', { marketPlace: 'SHOPEE', status: 'PENDING', frete: 0, itens: [item(ligados[1], 2, 49.5)] });
  const r1 = await u.api('POST', '/integracao/anymarket/empresa/1/sincronizar', {});
  conferir('1ª importação lê os pedidos novos do feed', r1.lidos >= 2, JSON.stringify(r1));
  let a = await pedidoDe(T, pago.id);
  let b = await pedidoDe(T, pendente.id);
  conferir('pago entrou como pedido aprovado (AI)', a && a.so === 'AI', JSON.stringify(a));
  conferir('aguardando pagamento entrou como orçamento (EA)', b && b.so === 'EA', JSON.stringify(b));
  let am = await estado();
  conferir('feed confirmado na AnyMarket depois de gravar', !am.feed[pago.id] && !am.feed[pendente.id] && a.feed === null, JSON.stringify([am.feed, a.feed]));
  const [{ n: antes }] = await u.sql(`SELECT COUNT(*) n FROM ${T('principal', 'cad_orca')} WHERE ANYMARKET = 'S'`);

  await simular(`/_simulador/pedido/${pendente.id}`, { status: 'PAID_WAITING_SHIP' });
  await simular(`/_simulador/pedido/${pago.id}`, { status: 'CANCELED' });
  const r2 = await u.api('POST', '/integracao/anymarket/empresa/1/sincronizar', {});
  a = await pedidoDe(T, pago.id);
  b = await pedidoDe(T, pendente.id);
  conferir('2ª importação: pendente pago virou pedido aprovado', b.so === 'AI', JSON.stringify(b));
  conferir('2ª importação: cancelado na AnyMarket foi cancelado no SAX', a.so === 'CA', JSON.stringify(a));
  conferir('2ª importação não gravou pedido novo', r2.importados === 0, JSON.stringify(r2));
  const r3 = await u.api('POST', '/integracao/anymarket/empresa/1/sincronizar', {});
  const [{ n: depois }] = await u.sql(`SELECT COUNT(*) n FROM ${T('principal', 'cad_orca')} WHERE ANYMARKET = 'S'`);
  conferir('importar de novo não duplica (idempotente)', Number(depois) === Number(antes) && r3.importados === 0, `${antes} → ${depois}`);
  am = await estado();
  conferir('o pedido cancelado pela própria AnyMarket não recebeu o cancelamento de volta', !am.historico.some((h) => h.pedido === pago.id), JSON.stringify(am.historico));
  return { canceladoNaAnyMarket: pago.id };
}

async function full(T, ligados) {
  const notasDo = async (pedido) => u.sql(`SELECT n.CODIGO c, n.NUMERO_NF numero, n.SITUACAO_NFE s, TRIM(n.CHAVE_NFE) chave, n.PROTOCOLO_NFE prot,
      (SELECT COUNT(*) FROM ${T('principal', 'xml_fatur')} x WHERE x.FATUR = n.CODIGO AND LENGTH(x.XML_NFE) > 0) xml,
      (SELECT COUNT(*) FROM ${T('principal', 'pedidos_nf')} x WHERE x.NF = n.CODIGO AND x.PEDIDO = n.PEDIDO) ligada
    FROM ${T('principal', 'cad_nf')} n WHERE n.PEDIDO = ? AND n.CLI_FOR = 'C' AND IFNULL(n.CANCELADA, 'N') <> 'S'`, [pedido]);
  const linha = async (id) => (await u.sql(`SELECT ID id, PEDIDO_ID pedido, IFNULL(PENDENCIA, '') pend, IFNULL(AVISOS, '') avisos, IFNULL(RETORNO_NOTA_ID, 0) rn
    FROM ${T('principal', 'pedido_anymarket')} WHERE EMPRESA_ID = 1 AND ANYMARKET_ID = ?`, [id]))[0];
  const comChave = await simular('/_simulador/pedido', { marketPlace: 'MERCADO_LIVRE', fulfillment: true, status: 'INVOICED', notaFull: 'COM_CHAVE', itens: [item(ligados[0], 1, 89.9)] });
  const semXml = await simular('/_simulador/pedido', { marketPlace: 'MERCADO_LIVRE', fulfillment: true, status: 'CONCLUDED', notaFull: 'SEM_XML', itens: [item(ligados[0], 1, 89.9)] });
  const semChave = await simular('/_simulador/pedido', { marketPlace: 'MERCADO_LIVRE', fulfillment: true, status: 'INVOICED', itens: [item(ligados[1], 1, 149)] });
  const shopee = await simular('/_simulador/pedido', { marketPlace: 'SHOPEE', fulfillment: true, status: 'INVOICED', itens: [item(ligados[0], 1, 89.9)] });
  const r = await u.api('POST', '/integracao/anymarket/empresa/1/sincronizar', {});
  conferir('Full: a leitura conta os faturados', Number(r.faturados_full) >= 3, JSON.stringify(r));

  const a = await linha(comChave.id);
  let na = await notasDo(a.pedido);
  const [oa] = await u.sql(`SELECT SITUACAO s FROM ${T('principal', 'cad_orca')} WHERE CODIGO = ?`, [a.pedido]);
  conferir('Full com a nota do marketplace: uma nota com o número, a chave e o protocolo dela, autorizada e com o XML',
    na.length === 1 && Number(na[0].numero) === 880000 + comChave.id && na[0].chave === comChave.invoice.accessKey && na[0].s === 'A' && Number(na[0].prot) > 0 && Number(na[0].xml) === 1, JSON.stringify(na));
  conferir('Full com a nota do marketplace: pedido faturado (FI), nota ligada ao pedido e sem pendência', oa.s === 'FI' && Number(na[0].ligada) === 1 && !a.pend, JSON.stringify([oa, a]));
  conferir('Full com a nota do marketplace: a nota fica marcada como avisada (não volta à AnyMarket)', Number(a.rn) === Number(na[0].c), JSON.stringify(a));

  const b = await linha(semXml.id);
  const nb = await notasDo(b.pedido);
  conferir('Full com o XML indisponível: nota com a chave, sem autorizar, e a pendência "XML pendente"', nb.length === 1 && nb[0].chave === semXml.invoice.accessKey && nb[0].s !== 'A' && /XML pendente/.test(b.pend), JSON.stringify([nb, b]));
  const [avisoNota] = await u.sql(`SELECT COUNT(*) n FROM ${T('principal', 'aviso_nota_fiscal_fulfillment')} WHERE NOTA_FISCAL_ID = ? AND API = 'ANYMARKET'`, [nb[0] ? nb[0].c : 0]);
  conferir('Full com o XML indisponível: aviso na tabela do desktop com a API ANYMARKET', Number(avisoNota.n) === 1, JSON.stringify(avisoNota));

  const c = await linha(semChave.id);
  const nc = await notasDo(c.pedido);
  conferir('Full sem a chave: nota com o número da série (não o do marketplace) e a pendência da transmissão',
    nc.length === 1 && Number(nc[0].numero) !== 880000 + semChave.id && /transmitir/.test(c.pend) && Number(c.rn) === 0, JSON.stringify([nc, c]));

  const d = await linha(shopee.id);
  const nd = await notasDo(d.pedido);
  conferir('Full da Shopee: não é faturado e fica com o aviso "faturar manualmente"', !nd.length && /faturar manualmente/.test(d.avisos), JSON.stringify([nd, d]));

  // "Faturar agora": não faz nota em dobro; o Full da Shopee continua manual (só Magalu e Mercado Livre)
  const f1 = (await u.api('POST', '/integracao/anymarket/pedidos/reprocessar', { ids: [b.id, c.id] }, { tolerar: true })) || {};
  const f0 = await u.api('POST', '/integracao/anymarket/pedidos/reprocessar', { ids: [a.id] }, { tolerar: true });
  conferir('o Full já faturado com a nota autorizada não oferece "Faturar agora" (409)', f0 === null, JSON.stringify(f0));
  const depois = [await notasDo(a.pedido), await notasDo(b.pedido), await notasDo(c.pedido)];
  conferir('"Faturar agora" não faz nota em dobro', depois.every((x) => x.length === 1), JSON.stringify([f1, depois]));
  conferir('"Faturar agora" mostra o que aconteceu com a nota', (f1.resultados || []).some((x) => x.faturamento && /já faturado|transmit|XML/.test(x.faturamento.descricao || '') || /XML pendente|transmitir/.test(x.pendencia || '')), JSON.stringify(f1));
  na = await notasDo(a.pedido);
  conferir('"Faturar agora" na nota já autorizada não mexe nela', na[0].s === 'A' && Number(na[0].xml) === 1, JSON.stringify(na));

  // Full importado antes de ligar o faturamento: entra com o aviso e o "Faturar agora" fatura
  await u.api('PUT', '/integracao/anymarket/empresa/1', { faturar_full: 'N' });
  const antigo = await simular('/_simulador/pedido', { marketPlace: 'MERCADO_LIVRE', fulfillment: true, status: 'INVOICED', notaFull: 'COM_CHAVE', itens: [item(ligados[1], 1, 149)] });
  await u.api('POST', '/integracao/anymarket/empresa/1/sincronizar', {});
  let e = await linha(antigo.id);
  conferir('com o faturamento desligado, o Full entra com o aviso "faturar manualmente" e sem nota', /faturar manualmente/.test(e.avisos) && !(await notasDo(e.pedido)).length, JSON.stringify(e));
  await u.api('PUT', '/integracao/anymarket/empresa/1', { faturar_full: 'S' });
  const lista = await u.api('GET', `/integracao/anymarket/pedidos?busca=${encodeURIComponent(antigo.marketPlaceNumber)}&limit=5&offset=0`);
  const naLista = (lista.data || []).find((x) => Number(x.anymarket_id) === antigo.id);
  conferir('a listagem oferece "Faturar agora" no Full ainda não faturado', naLista && naLista.pode_faturar === true, JSON.stringify(naLista));
  await u.api('POST', '/integracao/anymarket/pedidos/reprocessar', { ids: [e.id] });
  e = await linha(antigo.id);
  const ne = await notasDo(e.pedido);
  conferir('"Faturar agora" fatura o Full antigo com a nota do marketplace e tira o aviso', ne.length === 1 && ne[0].s === 'A' && !/faturar manualmente/.test(e.avisos), JSON.stringify([ne, e]));

  // A fila de retorno não manda à AnyMarket a nota que o marketplace emitiu
  await u.api('POST', '/integracao/anymarket/empresa/1/fila/enviar', {}, { tolerar: true });
  const [{ n: naFila }] = await u.sql(`SELECT COUNT(*) n FROM ${T('principal', 'pendencias_integracao')} WHERE API = 'ANYMARKET' AND OBJETO = 'NOTA_FISCAL' AND ID_OBJETO IN (?, ?)`, [na[0].c, ne[0].c]);
  const am = await estado();
  conferir('a nota do marketplace não volta à AnyMarket', Number(naFila) === 0 && !am.historico.some((h) => [comChave.id, antigo.id].includes(h.pedido)), JSON.stringify(am.historico.filter((h) => [comChave.id, antigo.id].includes(h.pedido))));
}

const esperarAte = async (fn, ms = 8000) => {
  const fim = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > fim) return v;
    await new Promise((ok) => setTimeout(ok, 300));
  }
};

async function tempoReal(T, ligados) {
  const ativou = await u.api('POST', '/integracao/anymarket/empresa/1/webhook', {}).catch((e) => ({ erro: e.message }));
  if (!ativou || ativou.erro || !ativou.data || !ativou.data.ativo) {
    conferir('Tempo real: ativar as notificações (a API precisa de API_URL_PUBLICA na própria máquina)', false, JSON.stringify(ativou));
    return;
  }
  let am = await estado();
  const regra = am.regras[0] || {};
  conferir('Tempo real: regra PUSH de pedidos cadastrada na AnyMarket com o código no cabeçalho',
    am.regras.length === 1 && regra.notificationEngine === 'PUSH' && regra.authentication && regra.authentication.type === 'HEADER' && regra.urlNotification === ativou.data.url, JSON.stringify(am.regras));
  const situacao = await u.api('GET', '/integracao/anymarket/empresa/1/webhook');
  conferir('Tempo real: a tela vê as notificações ativas e a regra existindo na AnyMarket', situacao.ativo && situacao.na_anymarket === true && !JSON.stringify(situacao).includes(regra.authentication.token), JSON.stringify(situacao));

  const novo = await simular('/_simulador/pedido', { marketPlace: 'MERCADO_LIVRE', itens: [item(ligados[0], 1, 89.9)] });
  const entrou = await esperarAte(async () => { const x = await pedidoDe(T, novo.id); return x && x.so === 'AI' ? x : null; });
  conferir('Tempo real: o pedido pago entra no SAX sem "Sincronizar" (pela notificação)', !!entrou, JSON.stringify(await pedidoDe(T, novo.id)));
  am = await estado();
  conferir('Tempo real: a AnyMarket recebeu 200 do SAX', am.notificacoes.some((n) => n.pedido === novo.id && n.status === 200), JSON.stringify(am.notificacoes));
  await simular(`/_simulador/pedido/${novo.id}`, { status: 'CANCELED' });
  const cancelou = await esperarAte(async () => { const x = await pedidoDe(T, novo.id); return x && x.so === 'CA' ? x : null; });
  conferir('Tempo real: cancelado na AnyMarket é cancelado no SAX na hora', !!cancelou, JSON.stringify(await pedidoDe(T, novo.id)));

  const full = await simular('/_simulador/pedido', { marketPlace: 'MERCADO_LIVRE', fulfillment: true, status: 'INVOICED', notaFull: 'COM_CHAVE', itens: [item(ligados[0], 1, 89.9)] });
  const faturou = await esperarAte(async () => { const x = await pedidoDe(T, full.id); return x && x.so === 'FI' ? x : null; }, 15000);
  conferir('Tempo real: o Full com a nota do marketplace entra e é faturado sem login (vendedor do pedido como usuário)', !!faturou, JSON.stringify(await pedidoDe(T, full.id)));

  const errado = await fetch(regra.urlNotification, { method: 'POST', headers: { 'Content-Type': 'application/json', [regra.authentication.name]: 'errado' }, body: JSON.stringify({ type: 'ORDER', content: { id: novo.id } }) });
  conferir('Tempo real: código errado no cabeçalho é recusado (401)', errado.status === 401, String(errado.status));
  const chaveErrada = await fetch(regra.urlNotification.replace(/[a-f0-9]{32}$/, 'f'.repeat(32)), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  conferir('Tempo real: chave desconhecida 404', chaveErrada.status === 404, String(chaveErrada.status));

  const desativou = await u.api('DELETE', '/integracao/anymarket/empresa/1/webhook');
  am = await estado();
  conferir('Tempo real: desativar apaga a regra na AnyMarket', desativou.data && desativou.data.ativo === false && am.regras.length === 0, JSON.stringify([desativou, am.regras]));
  // o feed ainda tem o pedido: a leitura de 5 minutos confirma sem gravar de novo
  const r = await u.api('POST', '/integracao/anymarket/empresa/1/sincronizar', {});
  conferir('Tempo real: a leitura do feed depois não grava o pedido de novo', r.importados === 0, JSON.stringify(r));
}

async function estoqueEPreco(T, ligados) {
  const conf = await u.api('GET', '/integracao/anymarket/empresa/1');
  const setores = (conf.setores || []).map((s) => Number(s.setor || s));
  conferir('a integração tem setores de estoque e tabela de preço (gerador)', setores.length > 0 && Number(conf.tabela_preco_produto_id) > 0, JSON.stringify([conf.setores, conf.tabela_preco_produto_id]));
  const c = await u.api('POST', '/integracao/anymarket/empresa/1/fila/conferir', {});
  conferir('conferir põe estoque e preço dos ligados na fila', c.estoque >= ligados.length && c.preco >= ligados.length, JSON.stringify(c));
  const envio = await u.api('POST', '/integracao/anymarket/empresa/1/fila/enviar', {});
  const am = await estado();
  for (const l of ligados) {
    const [s] = await u.sql(`SELECT IFNULL(SUM(ps.ESTOQUE * IF(ps.FATOR_QTDE > 0, ps.FATOR_QTDE, 1)), 0) e FROM ${T('principal', 'prod_setor')} ps
      WHERE ps.PRODUTO = ? AND ps.SETOR IN (?) AND ps.LIG_COD_REFERENCIA = 0`, [l.p, setores]);
    const q = Math.max(0, Math.trunc(Number(s.e) || 0));
    const e = am.estoque[l.sku];
    conferir(`estoque do SKU ${l.sku} na AnyMarket = saldo dos setores ${setores.join(',')} no SAX (${q})`, e && Number(e.quantity) === q, JSON.stringify(e));
  }
  // Preço: no SKU do produto criado pelo catálogo (PATCH products/:id/skus/:sku) ou nos anúncios (SKU_MARKETPLACE)
  const skusComPreco = new Set(am.chamadas.filter((c) => c.metodo === 'PATCH' && /^products\/\d+\/skus\/\d+$/.test(c.rota) && /"price"/.test(c.corpo || '')).map((c) => c.rota));
  const precos = skusComPreco.size + Object.keys(am.skus).length + am.anuncios.filter((x) => x.discountPrice > 0).length;
  conferir('preços enviados (SKU e anúncios)', precos >= ligados.length, JSON.stringify([[...skusComPreco], am.anuncios]));
  const fila = await u.api('GET', '/integracao/anymarket/empresa/1/fila?situacao=com_erro,esgotada');
  conferir('SKU que a AnyMarket recusa (AM-990001) fica na fila com o erro', fila.data.some((l) => /AM-990001/.test(l.resultado || l.mensagem || '')), JSON.stringify(fila.contagem));
  conferir('o envio mandou estoque e preço dos demais', envio.enviadas >= ligados.length, JSON.stringify([envio.enviadas, envio.erros]));
}

async function retorno(T, ligados) {
  const novo = await simular('/_simulador/pedido', { marketPlace: 'MERCADO_LIVRE', itens: [item(ligados[2], 1, 99.9)] });
  const cancelar = await simular('/_simulador/pedido', { marketPlace: 'MERCADO_LIVRE', itens: [item(ligados[3] || ligados[0], 1, 99.9)] });
  await u.api('POST', '/integracao/anymarket/empresa/1/sincronizar', {});
  const p1 = await pedidoDe(T, novo.id);
  const p2 = await pedidoDe(T, cancelar.id);
  conferir('pedidos do retorno importados', p1 && p1.so === 'AI' && p2 && p2.so === 'AI', JSON.stringify([p1, p2]));

  // Faturado com a NF-e ainda não autorizada: nada vai à AnyMarket
  const numeroNf = 940000 + (novo.id % 10000);
  const codigoRastreio = `AM${String(novo.id).padStart(9, '0')}BR`;
  const f = await faturar(T, p1.id, { numero: numeroNf, rastreio: codigoRastreio });
  let r = await u.api('POST', '/integracao/anymarket/empresa/1/fila/enviar', {});
  let am = await estado();
  conferir('NF-e não autorizada: o pedido continua sem nota na AnyMarket', statusNa(am, novo.id) === 'PAID_WAITING_SHIP' && r.varredura.notas === 0, JSON.stringify(r.varredura));

  // Autorizada: INVOICED com a chave; depois o rastreio põe PAID_WAITING_DELIVERY
  await u.sql(`UPDATE ${T('principal', 'cad_nf')} SET SITUACAO_NFE = 'A' WHERE CODIGO = ?`, [f.nota]);
  r = await u.api('POST', '/integracao/anymarket/empresa/1/fila/enviar', {});
  am = await estado();
  const fat = am.historico.find((h) => h.pedido === novo.id && h.status === 'INVOICED');
  conferir('nota autorizada informada (INVOICED com número, série e chave)', fat && String(fat.invoice.number) === String(numeroNf) && /^\d{44}$/.test(fat.invoice.accessKey), JSON.stringify(fat));
  r = await u.api('POST', '/integracao/anymarket/empresa/1/fila/enviar', {});
  am = await estado();
  const env = am.historico.find((h) => h.pedido === novo.id && h.status === 'PAID_WAITING_DELIVERY');
  conferir('rastreio enviado (PAID_WAITING_DELIVERY com o código)', env && env.tracking && env.tracking.number === codigoRastreio, JSON.stringify(am.historico.filter((h) => h.pedido === novo.id)));
  let reg = await pedidoDe(T, novo.id);
  conferir('pedido marcado como avisado (nota, rastreio e status)', Number(reg.rn) === Number(f.nota) && reg.rr === codigoRastreio && reg.rs === 'PAID_WAITING_DELIVERY', JSON.stringify(reg));

  // Entregue: CONCLUDED
  await u.sql(`UPDATE ${T('principal', 'codigo_rastreamento')} SET DATA_ENTREGA = NOW() WHERE CODIGO = ?`, [f.rastreio]);
  await u.api('POST', '/integracao/anymarket/empresa/1/fila/enviar', {});
  await u.api('POST', '/integracao/anymarket/empresa/1/fila/enviar', {});
  am = await estado();
  conferir('rastreio entregue → CONCLUDED na AnyMarket', statusNa(am, novo.id) === 'CONCLUDED', statusNa(am, novo.id));

  // Cancelado pela tela de Vendas → pendência STATUS_PEDIDO (sem chamar a AnyMarket) e CANCELED na AnyMarket
  const antesCancel = (await estado()).chamadas.length;
  await u.api('POST', `/pedidos_venda/${p2.id}/cancelar`, { motivo: 'Teste de ponta a ponta: cliente desistiu' });
  const [pend] = await u.sql(`SELECT COUNT(*) n FROM ${T('principal', 'pendencias_integracao')} WHERE API = 'ANYMARKET' AND OBJETO = 'STATUS_PEDIDO' AND ID_OBJETO = ?`, [p2.id]);
  conferir('o cancelamento gerou a pendência STATUS_PEDIDO sem chamar a AnyMarket', Number(pend.n) === 1 && (await estado()).chamadas.length === antesCancel, JSON.stringify(pend));
  await u.api('POST', '/integracao/anymarket/empresa/1/fila/enviar', {});
  am = await estado();
  conferir('cancelado no SAX → CANCELED na AnyMarket', statusNa(am, cancelar.id) === 'CANCELED', statusNa(am, cancelar.id));

  // Enviar de novo: nada a repetir
  const antes = am.historico.length;
  const r2 = await u.api('POST', '/integracao/anymarket/empresa/1/fila/enviar', {});
  am = await estado();
  conferir('enviar de novo não repete nota, rastreio nem cancelamento', am.historico.length === antes && r2.varredura.notas === 0 && r2.varredura.rastreios === 0 && r2.varredura.cancelamentos === 0, JSON.stringify(r2.varredura));

  // A leitura seguinte vê o cancelamento que o SAX mandou e não cria pendência
  await u.api('POST', '/integracao/anymarket/empresa/1/sincronizar', {});
  reg = await pedidoDe(T, cancelar.id);
  conferir('a leitura seguinte vê o pedido cancelado sem pendência', reg.so === 'CA' && !reg.pend, JSON.stringify(reg));
}

async function vinculos(T, ligados) {
  const alvo = ligados[0];
  const outro = ligados[1];
  const v = await u.api('GET', `/integracao/anymarket/vinculos/produto/${alvo.p}`);
  const e1 = v.empresas && v.empresas.find((e) => Number(e.empresa_id) === 1);
  const codigos = (e1 && e1.codigos || []).map((c) => (typeof c === 'string' ? c : c.codigo));
  conferir('vínculo do produto: empresa 1 marcada com o SKU', e1 && e1.integrar === 'S' && codigos.includes(alvo.sku), JSON.stringify(v));
  const repetido = await u.api('PUT', `/integracao/anymarket/vinculos/produto/${alvo.p}`, { empresas: [{ empresa_id: 1, integrar: 'S', codigos: [alvo.sku, outro.sku] }] }, { tolerar: true });
  const erro422 = u.falhas[u.falhas.length - 1] || '';
  conferir('código de outro produto na mesma empresa: 422', repetido === null && erro422.includes('-> 422') && erro422.includes(outro.sku), erro422);
  const [{ n: semMudar }] = await u.sql(`SELECT COUNT(*) n FROM ${T('publico', 'produto_anymarket_ids')} WHERE PRODUTO_ID = ? AND EMPRESA_ID = 1 AND ANYMARKET_ID = ?`, [alvo.p, outro.sku]);
  conferir('o 422 não gravou nada (tudo ou nada)', Number(semMudar) === 0, String(semMudar));
  const atual = (e1.codigos || []).map((c) => (typeof c === 'string' ? { codigo: c, tipo: 'SKU' } : c));
  const ok = await u.api('PUT', `/integracao/anymarket/vinculos/produto/${alvo.p}`, { empresas: [{ empresa_id: 1, integrar: 'S', prazo_adicional: 3, controle_preco: e1.controle_preco, atualizar_cadastro: e1.atualizar_cadastro, codigos: atual }] });
  const e1b = ok.empresas.find((e) => Number(e.empresa_id) === 1);
  conferir('gravar o prazo adicional', Number(e1b.prazo_adicional) === 3, JSON.stringify(e1b));
  const [log] = await u.sql(`SELECT COUNT(*) n FROM ${T('xlog', 'log_alteracao')} WHERE TABELA = 'cad_prod' AND REGISTRO_ID = ? AND RESUMO LIKE '%AnyMarket%'`, [String(alvo.p)]).catch(() => [{ n: -1 }]);
  conferir('a alteração do vínculo ficou no histórico do produto', Number(log.n) >= 1, JSON.stringify(log));
  const env = await u.api('POST', `/integracao/anymarket/vinculos/produto/${alvo.p}/enviar`, {});
  conferir('enviar agora põe estoque e preço na fila', env.empresas && env.empresas[0].estoque >= 1 && env.empresas[0].preco === 1, JSON.stringify(env));
  await u.api('POST', '/integracao/anymarket/empresa/1/fila/enviar', {});
  const am = await estado();
  conferir('o prazo adicional vai à AnyMarket em additionalTime', am.estoque[alvo.sku] && am.estoque[alvo.sku].additionalTime === 3, JSON.stringify(am.estoque[alvo.sku]));
  await u.api('PUT', `/integracao/anymarket/vinculos/produto/${alvo.p}`, { empresas: [{ empresa_id: 1, integrar: 'S', prazo_adicional: 0, controle_preco: e1.controle_preco, atualizar_cadastro: e1.atualizar_cadastro, codigos: atual }] });
}

const simuladorAnyMarket = async (metodo, rota, corpo) => {
  const { TOKEN } = require('./anymarket_simulado');
  const r = await fetch(`${URL_ANYMARKET}/v2/${rota}`, { method: metodo, headers: { 'Content-Type': 'application/json', gumgaToken: TOKEN, platform: 'TESTE' }, body: corpo ? JSON.stringify(corpo) : undefined });
  return r.json();
};
const idsDe = async (T, produto) => (await u.sql(`SELECT TRIM(ANYMARKET_ID) c FROM ${T('publico', 'produto_anymarket_ids')} WHERE PRODUTO_ID = ? AND EMPRESA_ID = 1 AND TIPO_CODIGO = 'ID'`, [produto])).map((x) => x.c);
const contar = (am, metodo, padrao) => am.chamadas.filter((c) => c.metodo === metodo && padrao.test(c.rota)).length;

async function catalogo(T, ligados) {
  const { MARCA_FOTO } = require('./dados/anymarket');
  let am = await estado();
  // Produtos simples criados pelo gerador
  for (const l of ligados) {
    const p = am.produtos.find((x) => x.skus.some((k) => k.partnerId === l.sku));
    const [c] = await u.sql(`SELECT MARCA m, GRUPO g FROM ${T('publico', 'cad_prod')} WHERE CODIGO = ?`, [l.p]);
    const sku = p && p.skus.find((k) => k.partnerId === l.sku);
    const marca = p && am.marcas.find((m) => m.id === Number(p.brand.id));
    const categoria = p && am.categorias.find((m) => m.id === Number(p.category.id));
    conferir(`produto ${l.p} criado na AnyMarket com o SKU ${l.sku} e o id do SKU gravado no SAX`, sku && (await idsDe(T, l.p)).includes(String(sku.id)), JSON.stringify(p && p.skus));
    conferir(`produto ${l.p}: marca e categoria do SAX (marca ${c.m}, grupo ${c.g})`, marca && marca.partnerId === String(c.m) && categoria && /^(grp|sub|cat)-\d+$/.test(categoria.partnerId || ''), JSON.stringify([marca, categoria]));
  }
  // Fotos por URL (a AnyMarket baixa pelo endereço público da API)
  const comFoto = ligados[0];
  const produtoAm = () => am.produtos.find((x) => x.skus.some((k) => k.partnerId === comFoto.sku));
  const [{ n: fotosSax }] = await u.sql(`SELECT COUNT(*) n FROM ${T('publico', 'fotos_prod')} WHERE PRODUTO = ? AND LENGTH(FOTO) > 0`, [comFoto.p]);
  conferir(`fotos do produto ${comFoto.p} na AnyMarket (${fotosSax}) pela URL da API, a 1ª como principal`, produtoAm().images.length === Number(fotosSax) && produtoAm().images.every((i) => /\/produto\/foto\/arquivo\/\d+\?v=\w+$/.test(i.originalImage || i.url)) && produtoAm().images.filter((i) => i.main).length === 1, JSON.stringify(produtoAm().images));
  const url = (produtoAm().images[0] || {}).originalImage || '';
  if (/^http:\/\/(localhost|127\.0\.0\.1)/.test(url)) {
    const r = await fetch(url);
    conferir('a URL da foto abre a imagem na API (sem login)', r.ok && /image\//.test(r.headers.get('content-type') || ''), `${r.status} ${r.headers.get('content-type')}`);
  }
  // Grade: produto com variações, um SKU por variação ativa
  const [g] = await u.sql(`SELECT GRADE_ID g, TRIM(ANYMARKET_ID) id FROM ${T('publico', 'grade_anymarket_ids')} WHERE EMPRESA_ID = 1 AND TIPO_CODIGO = 'ID' ORDER BY ID LIMIT 1`);
  conferir('a grade foi criada na AnyMarket (id gravado no SAX)', !!g, 'sem grade_anymarket_ids');
  if (g) {
    const pg = am.produtos.find((x) => String(x.id) === g.id);
    const [{ n: ativas }] = await u.sql(`SELECT COUNT(*) n FROM ${T('publico', 'cad_prod')} WHERE GRADE = ? AND IFNULL(ATIVO, 'S') <> 'N'`, [g.g]);
    conferir(`grade ${g.g}: produto com variações e ${ativas} SKU(s) com as características`, pg && pg.hasVariations && pg.skus.filter((k) => k.active !== false).length === Number(ativas) && pg.skus.every((k) => k.variations && Object.keys(k.variations).length), JSON.stringify(pg && pg.skus));
    conferir('grade: a foto da grade foi para a AnyMarket', pg && pg.images.length >= 1, JSON.stringify(pg && pg.images));
  }
  // Enviar de novo: atualiza o cadastro (PATCH) sem criar produto, SKU nem foto
  const antes = { postProd: contar(am, 'POST', /^products$/), postSku: contar(am, 'POST', /^products\/\d+\/skus$/), img: contar(am, 'POST', /images$/) + contar(am, 'DELETE', /images\/\d+$/), patch: contar(am, 'PATCH', /^products\/\d+$/) };
  await u.api('POST', `/integracao/anymarket/vinculos/produto/${comFoto.p}/enviar`, {});
  await u.api('POST', '/integracao/anymarket/empresa/1/fila/enviar', {});
  am = await estado();
  const depois = { postProd: contar(am, 'POST', /^products$/), postSku: contar(am, 'POST', /^products\/\d+\/skus$/), img: contar(am, 'POST', /images$/) + contar(am, 'DELETE', /images\/\d+$/), patch: contar(am, 'PATCH', /^products\/\d+$/) };
  conferir('enviar de novo atualiza o cadastro sem criar produto, SKU ou foto', depois.postProd === antes.postProd && depois.postSku === antes.postSku && depois.img === antes.img && depois.patch > antes.patch, JSON.stringify([antes, depois]));
  // Foto nova vai; removida sai
  const { pngDemo } = require('./dados/magento2');
  const [m] = await u.sql(`SELECT IFNULL(MAX(SEQ), 0) s FROM ${T('publico', 'fotos_prod')} WHERE PRODUTO = ?`, [comFoto.p]);
  const nova = await u.inserir('publico', 'fotos_prod', [{ PRODUTO: comFoto.p, SEQ: Number(m.s) + 1, DESCRICAO: `${MARCA_FOTO} teste`, FOTO: pngDemo([10, 10, 200]) }]);
  await u.api('POST', `/integracao/anymarket/vinculos/produto/${comFoto.p}/enviar`, {});
  await u.api('POST', '/integracao/anymarket/empresa/1/fila/enviar', {});
  am = await estado();
  conferir('foto nova incluída na AnyMarket', produtoAm().images.length === Number(fotosSax) + 1 && produtoAm().images.some((i) => new RegExp(`/arquivo/${nova}\\?`).test(i.originalImage || '')), JSON.stringify(produtoAm().images));
  await u.sql(`DELETE FROM ${T('publico', 'fotos_prod')} WHERE CODIGO = ?`, [nova]);
  await u.api('POST', `/integracao/anymarket/vinculos/produto/${comFoto.p}/enviar`, {});
  await u.api('POST', '/integracao/anymarket/empresa/1/fila/enviar', {});
  am = await estado();
  conferir('foto removida no SAX sai da AnyMarket', produtoAm().images.length === Number(fotosSax) && !produtoAm().images.some((i) => new RegExp(`/arquivo/${nova}\\?`).test(i.originalImage || '')), JSON.stringify(produtoAm().images));
  // Consulta dos produtos da AnyMarket com o produto do SAX ligado
  const cons = await u.api('GET', `/integracao/anymarket/empresa/1/produtos?sku=${encodeURIComponent(comFoto.sku)}`);
  const s0 = cons.data && cons.data[0] && cons.data[0].skus.find((k) => k.partner_id === comFoto.sku);
  conferir('consulta de produtos: o SKU volta com o produto do SAX ligado', s0 && s0.produto_sax && s0.produto_sax.produto_id === Number(comFoto.p), JSON.stringify(cons));
  // Ligar um produto que já está na AnyMarket (cadastrado lá com o código do SAX como partnerId)
  const [fora] = await u.sql(`SELECT f.PRODUTO_ID p FROM ${T('publico', 'produto_anymarket_filial')} f JOIN ${T('publico', 'cad_prod')} c ON c.CODIGO = f.PRODUTO_ID
    WHERE f.EMPRESA_ID = 1 AND f.INTEGRAR_ANYMARKET = 'S' AND IFNULL(c.GRADE, 0) = 0
      AND NOT EXISTS (SELECT 1 FROM ${T('publico', 'produto_anymarket_ids')} i WHERE i.PRODUTO_ID = f.PRODUTO_ID AND i.EMPRESA_ID = 1) ORDER BY f.PRODUTO_ID LIMIT 1`);
  conferir('o gerador deixou um produto marcado fora da AnyMarket', !!fora, 'nenhum');
  if (!fora) return;
  const base = am.produtos[0];
  const criado = await simuladorAnyMarket('POST', 'products', { title: 'Produto já cadastrado na AnyMarket', description: 'Cadastrado direto no painel', category: { id: base.category.id }, brand: { id: base.brand.id }, priceFactor: 1, skus: [{ title: 'Produto já cadastrado na AnyMarket', partnerId: String(fora.p), price: 10, amount: 0 }] });
  const sug = await u.api('GET', `/integracao/anymarket/empresa/1/produtos?sku=${fora.p}`);
  const k = sug.data && sug.data[0] && sug.data[0].skus[0];
  conferir('consulta de produtos: sugere o produto do SAX pelo código', k && !k.produto_sax && k.sugestao_sax && k.sugestao_sax.produto_id === Number(fora.p), JSON.stringify(sug));
  // O produto da AnyMarket do 1º ligado não pode ser ligado a outro produto do SAX (código em uso: 422, nada gravado)
  const nFalhas = u.falhas.length;
  const r422 = await u.api('POST', `/integracao/anymarket/vinculos/produto/${fora.p}/ligar`, { empresa_id: 1, produto_anymarket_id: produtoAm().id }, { tolerar: true });
  const erro = u.falhas.length > nFalhas ? u.falhas[u.falhas.length - 1] : '';
  conferir('ligar ao produto da AnyMarket de outro produto do SAX: 422 com o código em uso', r422 === null && erro.includes('-> 422') && erro.includes(comFoto.sku) && !(await idsDe(T, fora.p)).length, erro);
  const lig = await u.api('POST', `/integracao/anymarket/vinculos/produto/${fora.p}/ligar`, { empresa_id: 1, produto_anymarket_id: criado.id });
  conferir('ligar: grava o SKU e o id do SKU e marca o produto', lig.skus_ligados === 1 && (await idsDe(T, fora.p)).includes(String(criado.skus[0].id)), JSON.stringify(lig));
  await u.api('POST', `/integracao/anymarket/vinculos/produto/${fora.p}/enviar`, {});
  await u.api('POST', '/integracao/anymarket/empresa/1/fila/enviar', {});
  am = await estado();
  conferir('o preço do produto ligado vai ao SKU dele na AnyMarket', am.chamadas.some((c) => c.metodo === 'PATCH' && c.rota === `products/${criado.id}/skus/${criado.skus[0].id}` && /"price"/.test(c.corpo || '')), 'sem PATCH do preço');
}

(async () => {
  await u.prepararApi();
  const T = u.T;
  const ligados = await produtosLigados(T);
  if (ligados.length < 3) { console.error('Rode antes: node demo/dados/anymarket.js --limpar'); await u.fechar(); process.exit(1); }
  await pedidos(T, ligados);
  await full(T, ligados);
  await tempoReal(T, ligados);
  await estoqueEPreco(T, ligados);
  await retorno(T, ligados);
  await vinculos(T, ligados);
  await catalogo(T, ligados);
  await u.fechar();
  console.log(falhas ? `${falhas} falha(s)` : 'Tudo certo.');
  process.exitCode = falhas ? 1 : 0;
})().catch(async (e) => { console.error(e.message); await u.fechar(); process.exit(1); });
