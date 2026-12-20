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
// Rodar: DEMO_API=http://localhost:3043 node demo/testar_anymarket.js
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
     AND i.ANYMARKET_ID <> 'AM-990001' ORDER BY i.PRODUTO_ID`);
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
  const precos = Object.keys(am.skus).length + am.anuncios.filter((x) => x.discountPrice > 0).length;
  conferir('preços enviados (SKU e anúncios)', precos >= ligados.length, JSON.stringify([am.skus, am.anuncios]));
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
  const ok = await u.api('PUT', `/integracao/anymarket/vinculos/produto/${alvo.p}`, { empresas: [{ empresa_id: 1, integrar: 'S', prazo_adicional: 3, controle_preco: e1.controle_preco, codigos: atual }] });
  const e1b = ok.empresas.find((e) => Number(e.empresa_id) === 1);
  conferir('gravar o prazo adicional', Number(e1b.prazo_adicional) === 3, JSON.stringify(e1b));
  const [log] = await u.sql(`SELECT COUNT(*) n FROM ${T('xlog', 'log_alteracao')} WHERE TABELA = 'cad_prod' AND REGISTRO_ID = ? AND RESUMO LIKE '%AnyMarket%'`, [String(alvo.p)]).catch(() => [{ n: -1 }]);
  conferir('a alteração do vínculo ficou no histórico do produto', Number(log.n) >= 1, JSON.stringify(log));
  const env = await u.api('POST', `/integracao/anymarket/vinculos/produto/${alvo.p}/enviar`, {});
  conferir('enviar agora põe estoque e preço na fila', env.empresas && env.empresas[0].estoque >= 1 && env.empresas[0].preco === 1, JSON.stringify(env));
  await u.api('POST', '/integracao/anymarket/empresa/1/fila/enviar', {});
  const am = await estado();
  conferir('o prazo adicional vai à AnyMarket em additionalTime', am.estoque[alvo.sku] && am.estoque[alvo.sku].additionalTime === 3, JSON.stringify(am.estoque[alvo.sku]));
  await u.api('PUT', `/integracao/anymarket/vinculos/produto/${alvo.p}`, { empresas: [{ empresa_id: 1, integrar: 'S', prazo_adicional: 0, controle_preco: e1.controle_preco, codigos: atual }] });
}

(async () => {
  await u.prepararApi();
  const T = u.T;
  const ligados = await produtosLigados(T);
  if (ligados.length < 3) { console.error('Rode antes: node demo/dados/anymarket.js --limpar'); await u.fechar(); process.exit(1); }
  await pedidos(T, ligados);
  await estoqueEPreco(T, ligados);
  await retorno(T, ligados);
  await vinculos(T, ligados);
  await u.fechar();
  console.log(falhas ? `${falhas} falha(s)` : 'Tudo certo.');
  process.exitCode = falhas ? 1 : 0;
})().catch(async (e) => { console.error(e.message); await u.fechar(); process.exit(1); });
