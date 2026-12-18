// Teste de ponta a ponta da integração Loja Integrada no demo: API demo + loja simulada (demo/lojaintegrada_simulado.js,
// porta 3095), nada sai da máquina.
// Pré-requisito: a API demo e o simulador no ar e o gerador já rodado (node demo/dados/lojaintegrada.js --limpar).
// Pedidos (etapa 2): cria pedidos na loja simulada (pago, boleto aguardando), importa pela API, confere o cad_orca, paga o
// boleto, cancela o pago na loja, importa de novo (aprova e cancela no SAX) e confere que importar outra vez não duplica.
// Fila (etapas 3 e 4): estoque e preço de todos os ligados (conferir + enviar) batem com o SAX na loja; código que a loja
// não tem fica na fila com o erro.
// Retorno (etapa 5): pedido faturado no SAX (nota e rastreio fictícios) recebe a nota (multipart), a situação ao faturar,
// o rastreio no envio e a situação "enviado"; pedido cancelado pela tela de Vendas fica cancelado na loja; o pedido
// cancelado pela própria loja não recebe o cancelamento de volta; enviar de novo não repete nada.
// Vínculos (Mais ações > Loja Integrada): ler, 422 do código de outro produto, gravar com log e "enviar agora".
// Rodar: DEMO_API=http://localhost:3043 node demo/testar_lojaintegrada.js
const u = require('./dados/util');
const { IDS_LOJA } = require('./dados/lojaintegrada');

const URL_LOJA = `http://127.0.0.1:${process.env.PORTA_LOJAINTEGRADA || 3095}`;
const MARCA_NOTA = 'LOJAINT-DEMO';
const simular = async (rota, corpo) => (await fetch(`${URL_LOJA}${rota}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) })).json();
const estado = async () => (await fetch(`${URL_LOJA}/_simulador/estado`)).json();
const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));
let falhas = 0;
function conferir(nome, ok, detalhe = '') {
  console.log(`${ok ? 'ok  ' : 'FALHA'} ${nome}${ok ? '' : ` — ${detalhe}`}`);
  if (!ok) falhas += 1;
}

async function produtosLigados(T) {
  return u.sql(`SELECT i.PRODUTO_ID p, TRIM(i.LOJAINTEGRADA_ID) id, TRIM(c.DESCRICAO) d FROM ${T('publico', 'produto_lojaintegrada_ids')} i
    JOIN ${T('publico', 'cad_prod')} c ON c.CODIGO = i.PRODUTO_ID WHERE i.EMPRESA_ID = 1 AND i.LOJAINTEGRADA_ID IN (?) ORDER BY i.LOJAINTEGRADA_ID`, [IDS_LOJA.map(String)]);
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

const pedidoDe = async (T, numero) => (await u.sql(`SELECT p.SITUACAO s, p.PEDIDO_ID id, IFNULL(p.PENDENCIA, '') pend, o.SITUACAO so, p.RETORNO_SITUACAO rs, p.RETORNO_NOTA_ID rn,
    p.RETORNO_RASTREIO rr, p.ENVIO_ID envio FROM ${T('principal', 'pedido_lojaintegrada')} p LEFT JOIN ${T('principal', 'cad_orca')} o ON o.CODIGO = p.PEDIDO_ID
    WHERE p.EMPRESA_ID = 1 AND p.NUMERO = ?`, [numero]))[0];

async function pedidos(T, ligados) {
  const item = (i, quantidade, preco) => ({ produto: Number(ligados[i].id), sku: `LI-${ligados[i].id}`, nome: ligados[i].d, quantidade, preco });
  const pago = await simular('/_simulador/pedido', { situacao: 'pedido_pago', pagamento: 'pagsegurov2', itens: [item(0, 1, 89.9)] });
  const boleto = await simular('/_simulador/pedido', { situacao: 'aguardando_pagamento', pagamento: 'boleto', frete: 0, itens: [item(1, 2, 49.5)] });
  await espera(1100);
  const r1 = await u.api('POST', '/integracao/lojaintegrada/empresa/1/sincronizar', {});
  conferir('1ª importação lê os pedidos novos', r1.lidos >= 2, JSON.stringify(r1));
  let a = await pedidoDe(T, pago.numero);
  let b = await pedidoDe(T, boleto.numero);
  conferir('pago entrou como pedido aprovado (AI)', a && a.so === 'AI', JSON.stringify(a));
  conferir('aguardando pagamento entrou como orçamento (EA)', b && b.so === 'EA', JSON.stringify(b));
  const [{ n: antes }] = await u.sql(`SELECT COUNT(*) n FROM ${T('principal', 'cad_orca')} WHERE LOJA_INTEGRADA = 'S'`);

  await espera(1100);
  await simular(`/_simulador/pedido/${boleto.numero}`, { situacao: 'pedido_pago' });
  await simular(`/_simulador/pedido/${pago.numero}`, { situacao: 'pedido_cancelado' });
  const r2 = await u.api('POST', '/integracao/lojaintegrada/empresa/1/sincronizar', {});
  a = await pedidoDe(T, pago.numero);
  b = await pedidoDe(T, boleto.numero);
  conferir('2ª importação: boleto pago virou pedido aprovado', b.so === 'AI', JSON.stringify(b));
  conferir('2ª importação: cancelado na loja foi cancelado no SAX, sem devolver o cancelamento', a.so === 'CA' && a.s === 'C' && a.rs === 'pedido_cancelado', JSON.stringify(a));
  conferir('2ª importação não gravou pedido novo', r2.importados === 0, JSON.stringify(r2));
  const r3 = await u.api('POST', '/integracao/lojaintegrada/empresa/1/sincronizar', {});
  const [{ n: depois }] = await u.sql(`SELECT COUNT(*) n FROM ${T('principal', 'cad_orca')} WHERE LOJA_INTEGRADA = 'S'`);
  conferir('importar de novo não duplica (idempotente)', Number(depois) === Number(antes) && r3.importados === 0, `${antes} → ${depois}`);
  return { canceladoNaLoja: pago.numero };
}

async function estoqueEPreco(T, ligados) {
  const conf = await u.api('GET', '/integracao/lojaintegrada/empresa/1');
  const setores = (conf.setores_estoque || []).map((s) => Number(s.setor || s));
  const tabela = Number(conf.tabela_preco_produto_id || (conf.configuracao && conf.configuracao.tabela_preco_produto_id));
  conferir('a integração tem setor de estoque e tabela de preço (gerador)', setores.length > 0 && tabela > 0, JSON.stringify([conf.setores_estoque, tabela]));
  const c = await u.api('POST', '/integracao/lojaintegrada/empresa/1/fila/conferir', {});
  conferir('conferir põe estoque e preço de todos os ligados na fila', c.estoque >= ligados.length && c.preco >= ligados.length, JSON.stringify(c));
  const envio = await u.api('POST', '/integracao/lojaintegrada/empresa/1/fila/enviar', {});
  const loja = await estado();
  const hoje = new Date().toISOString().slice(0, 10);
  for (const l of ligados) {
    const [s] = await u.sql(`SELECT IFNULL(SUM(ps.ESTOQUE * IF(ps.FATOR_QTDE > 0, ps.FATOR_QTDE, 1)), 0) e FROM ${T('principal', 'prod_setor')} ps
      WHERE ps.PRODUTO = ? AND ps.SETOR IN (?) AND ps.LIG_COD_REFERENCIA = 0`, [l.p, setores]);
    const q = Math.max(0, Math.trunc(Number(s.e) || 0));
    const e = loja.estoque[l.id];
    conferir(`estoque do produto ${l.id} na loja = saldo dos setores ${setores.join(',')} no SAX (${q})`, e && Number(e.quantidade) === q && e.gerenciado === true && Number.isInteger(e.situacao_em_estoque), JSON.stringify(e));
    const [p] = await u.sql(`SELECT pt.PRECO preco, pt.PROMOCAO promo, IFNULL(pt.PROMOCIONAL_MARCADO, 'N') marcado, IF(pt.VALID_PROM > '1900-01-01', DATE_FORMAT(pt.VALID_PROM, '%Y-%m-%d'), '') validade,
        c.CUSTO_MEDIO custo, IFNULL(c.INDEXADO, 'N') indexado FROM ${T('publico', 'prod_tabprecos')} pt JOIN ${T('publico', 'cad_prod')} c ON c.CODIGO = pt.PRODUTO
      WHERE pt.PRODUTO = ? AND pt.TABELA = ? AND IFNULL(pt.LIG_PROD_REFERENCIA, 0) = 0 LIMIT 1`, [l.p, tabela]);
    const v = loja.precos[l.id];
    if (!p || p.indexado === 'S') { conferir(`preço do produto ${l.id}`, true); continue; }
    const r2 = (x) => Math.round(Number(x) * 100) / 100;
    const promoAtiva = p.marcado === 'S' && r2(p.promo) > 0 && r2(p.promo) < r2(p.preco) && (!p.validade || p.validade >= hoje);
    conferir(`preço do produto ${l.id} na loja = tabela ${tabela} do SAX (cheio ${r2(p.preco)}, promocional ${promoAtiva ? r2(p.promo) : 'null'}, custo ${r2(p.custo)})`,
      v && Math.abs(v.cheio - r2(p.preco)) < 0.01 && (promoAtiva ? Math.abs(v.promocional - r2(p.promo)) < 0.01 : v.promocional === null) && Math.abs(v.custo - r2(p.custo)) < 0.01, JSON.stringify(v));
  }
  const fila = await u.api('GET', '/integracao/lojaintegrada/empresa/1/fila?situacao=com_erro,esgotada');
  conferir('código que a loja não tem (990001) fica na fila com o erro', fila.data.some((l) => /990001 não existe na loja/.test(l.resultado)), JSON.stringify(fila.contagem));
  conferir('o envio mandou estoque e preço dos demais produtos', envio.enviadas >= 2 * (ligados.length - 1), JSON.stringify([envio.enviadas, envio.erros]));
}

async function retorno(T, ligados, { canceladoNaLoja }) {
  const item = (i) => ({ produto: Number(ligados[i].id), sku: `LI-${ligados[i].id}`, nome: ligados[i].d, quantidade: 1, preco: 99.9 });
  const novo = await simular('/_simulador/pedido', { situacao: 'pedido_pago', pagamento: 'pagali-pix', itens: [item(2)] });
  const cancelar = await simular('/_simulador/pedido', { situacao: 'pedido_pago', pagamento: 'pagali-pix', itens: [item(3)] });
  await espera(1100);
  await u.api('POST', '/integracao/lojaintegrada/empresa/1/sincronizar', {});
  const p1 = await pedidoDe(T, novo.numero);
  const p2 = await pedidoDe(T, cancelar.numero);
  conferir('pedidos do retorno importados', p1 && p1.so === 'AI' && p2 && p2.so === 'AI', JSON.stringify([p1, p2]));

  // Faturado no SAX com a NF-e ainda não autorizada: a varredura não manda nada
  const numeroNf = 930000 + (novo.numero % 10000);
  const codigoRastreio = `LI${String(novo.numero).padStart(9, '0')}BR`;
  const f = await faturar(T, p1.id, { numero: numeroNf, rastreio: codigoRastreio });
  let r = await u.api('POST', '/integracao/lojaintegrada/empresa/1/fila/enviar', {});
  let loja = await estado();
  conferir('NF-e não autorizada: nada de nota na loja', !loja.notas.some((n) => n.sale_number === novo.numero) && r.varredura.notas === 0, JSON.stringify(r.varredura));
  conferir('rastreio sem nota autorizada já vai ao envio do pedido', loja.rastreios[p1.envio] === codigoRastreio, JSON.stringify(loja.rastreios));

  // Autorizada: nota (multipart, com a chave) e a situação ao faturar; o rastreio já tinha posto "enviado" e a situação não volta atrás
  await u.sql(`UPDATE ${T('principal', 'cad_nf')} SET SITUACAO_NFE = 'A' WHERE CODIGO = ?`, [f.nota]);
  r = await u.api('POST', '/integracao/lojaintegrada/empresa/1/fila/enviar', {});
  loja = await estado();
  const nota = loja.notas.find((n) => n.sale_number === novo.numero);
  conferir('nota autorizada informada no pedido da loja (número, série e chave de acesso)', nota && String(nota.invoice_number) === String(numeroNf) && /^\d{44}$/.test(nota.access_key) && !!nota.date && !!nota.url, JSON.stringify(nota));
  const pedidoLoja = loja.pedidos.find((x) => x.numero === novo.numero);
  conferir('situação na loja: pedido_enviado (o rastreio veio antes e a situação ao faturar não volta atrás)', pedidoLoja.situacao.codigo === 'pedido_enviado', pedidoLoja.situacao.codigo);
  const chamadasNovo = loja.chamadas.filter((c) => c.rota === `situacao/pedido/${novo.numero}`);
  conferir('situação mandada uma vez só (sem em_separacao depois de enviado)', chamadasNovo.length === 1, JSON.stringify(chamadasNovo));
  let reg = await pedidoDe(T, novo.numero);
  conferir('pedido marcado como avisado (nota, rastreio e situação)', Number(reg.rn) === Number(f.nota) && reg.rr === codigoRastreio && reg.rs === 'pedido_enviado', JSON.stringify(reg));

  // Faturado sem rastreio: a nota vai e a "situação ao faturar" do gerador (pedido_em_separacao) vai à loja
  const terceiro = await simular('/_simulador/pedido', { situacao: 'pedido_pago', pagamento: 'pagali-pix', itens: [item(1)] });
  await espera(1100);
  await u.api('POST', '/integracao/lojaintegrada/empresa/1/sincronizar', {});
  const p3 = await pedidoDe(T, terceiro.numero);
  const f3 = await faturar(T, p3.id, { numero: numeroNf + 1 });
  await u.sql(`UPDATE ${T('principal', 'cad_nf')} SET SITUACAO_NFE = 'A' WHERE CODIGO = ?`, [f3.nota]);
  await u.api('POST', '/integracao/lojaintegrada/empresa/1/fila/enviar', {});
  loja = await estado();
  conferir('faturado sem rastreio: nota informada e situação ao faturar (pedido_em_separacao) na loja',
    loja.notas.some((n) => n.sale_number === terceiro.numero) && loja.pedidos.find((x) => x.numero === terceiro.numero).situacao.codigo === 'pedido_em_separacao', '');

  // Entregue: a data de entrega no rastreio põe a situação pedido_entregue
  await u.sql(`UPDATE ${T('principal', 'codigo_rastreamento')} SET DATA_ENTREGA = NOW() WHERE CODIGO = ?`, [f.rastreio]);
  await u.api('POST', '/integracao/lojaintegrada/empresa/1/fila/enviar', {});
  loja = await estado();
  conferir('rastreio entregue → pedido_entregue na loja', loja.pedidos.find((x) => x.numero === novo.numero).situacao.codigo === 'pedido_entregue', '');

  // Cancelado pela tela de Vendas → pendência STATUS_PEDIDO (sem chamar a loja) e cancelado na loja
  const antesCancel = (await estado()).chamadas.length;
  await u.api('POST', `/pedidos_venda/${p2.id}/cancelar`, { motivo: 'Teste de ponta a ponta: cliente desistiu' });
  const [pend] = await u.sql(`SELECT COUNT(*) n FROM ${T('principal', 'pendencias_integracao')} WHERE API = 'LOJA_INTEGRADA' AND OBJETO = 'STATUS_PEDIDO' AND ID_OBJETO = ?`, [p2.id]);
  conferir('o cancelamento gerou a pendência STATUS_PEDIDO sem chamar a loja', Number(pend.n) === 1 && (await estado()).chamadas.length === antesCancel, JSON.stringify(pend));
  await u.api('POST', '/integracao/lojaintegrada/empresa/1/fila/enviar', {});
  loja = await estado();
  conferir('cancelado no SAX → pedido_cancelado na loja', loja.pedidos.find((x) => x.numero === cancelar.numero).situacao.codigo === 'pedido_cancelado', '');
  conferir('o pedido cancelado pela própria loja não recebeu o cancelamento de volta', !loja.chamadas.some((c) => c.metodo === 'PUT' && c.rota === `situacao/pedido/${canceladoNaLoja}`), '');

  // Enviar de novo: nada a repetir
  const antes = (await estado()).chamadas.length;
  const r2 = await u.api('POST', '/integracao/lojaintegrada/empresa/1/fila/enviar', {});
  const novas = (await estado()).chamadas.slice(antes).filter((c) => /situacao\/pedido|pedido_envio|pedido\/nf/.test(c.rota));
  conferir('enviar de novo não repete nota, rastreio, situação nem cancelamento', novas.length === 0 && r2.varredura.notas === 0 && r2.varredura.rastreios === 0 && r2.varredura.cancelamentos === 0, JSON.stringify([novas, r2.varredura]));

  // Importar depois: o cancelamento que o SAX mandou volta da loja e não vira pendência
  await espera(1100);
  await u.api('POST', '/integracao/lojaintegrada/empresa/1/sincronizar', {});
  reg = await pedidoDe(T, cancelar.numero);
  conferir('a leitura seguinte vê o pedido cancelado na loja sem pendência', reg.so === 'CA' && !reg.pend, JSON.stringify(reg));
}

async function vinculos(T, ligados) {
  const alvo = ligados[0];
  const outro = ligados[1];
  const v = await u.api('GET', `/integracao/lojaintegrada/vinculos/produto/${alvo.p}`);
  const e1 = v.empresas && v.empresas.find((e) => e.empresa_id === 1);
  conferir('vínculo do produto: empresa 1 marcada com o código da loja', e1 && e1.integrar === 'S' && e1.codigos.includes(alvo.id), JSON.stringify(v));
  const repetido = await u.api('PUT', `/integracao/lojaintegrada/vinculos/produto/${alvo.p}`, { empresas: [{ empresa_id: 1, integrar: 'S', prazo_adicional: 2, codigos: [alvo.id, outro.id] }] }, { tolerar: true });
  const erro422 = u.falhas[u.falhas.length - 1] || '';
  conferir('código de outro produto na mesma empresa: 422 com quem usa', repetido === null && erro422.includes('-> 422') && erro422.includes(`o código ${outro.id} já é do produto ${outro.p}`), erro422);
  const [{ n: semMudar }] = await u.sql(`SELECT COUNT(*) n FROM ${T('publico', 'produto_lojaintegrada_ids')} WHERE PRODUTO_ID = ? AND EMPRESA_ID = 1`, [alvo.p]);
  conferir('o 422 não gravou nada (tudo ou nada)', Number(semMudar) === 1, String(semMudar));
  const ok = await u.api('PUT', `/integracao/lojaintegrada/vinculos/produto/${alvo.p}`, { empresas: [{ empresa_id: 1, integrar: 'S', prazo_adicional: 3, codigos: [alvo.id] }] });
  const e1b = ok.empresas.find((e) => e.empresa_id === 1);
  conferir('gravar o prazo adicional', e1b.prazo_adicional === 3 && e1b.codigos.join() === alvo.id, JSON.stringify(e1b));
  const [log] = await u.sql(`SELECT COUNT(*) n FROM ${T('xlog', 'log_alteracao')} WHERE TABELA = 'cad_prod' AND REGISTRO_ID = ? AND RESUMO LIKE '%Loja Integrada%'`, [String(alvo.p)]).catch(() => [{ n: -1 }]);
  conferir('a alteração do vínculo ficou no histórico do produto', Number(log.n) >= 1, JSON.stringify(log));
  const env = await u.api('POST', `/integracao/lojaintegrada/vinculos/produto/${alvo.p}/enviar`, {});
  conferir('enviar agora põe estoque e preço na fila', env.empresas && env.empresas[0].estoque === 1 && env.empresas[0].preco === 1, JSON.stringify(env));
  await u.api('POST', '/integracao/lojaintegrada/empresa/1/fila/enviar', {});
  conferir('o prazo adicional vai à loja em situacao_em_estoque', (await estado()).estoque[alvo.id].situacao_em_estoque === 3, JSON.stringify((await estado()).estoque[alvo.id]));
  await u.api('PUT', `/integracao/lojaintegrada/vinculos/produto/${alvo.p}`, { empresas: [{ empresa_id: 1, integrar: 'S', prazo_adicional: 0, codigos: [alvo.id] }] });
}

(async () => {
  await u.prepararApi();
  const T = u.T;
  const ligados = await produtosLigados(T);
  if (ligados.length < 4) { console.error('Rode antes: node demo/dados/lojaintegrada.js --limpar'); await u.fechar(); process.exit(1); }
  const ctx = await pedidos(T, ligados);
  await estoqueEPreco(T, ligados);
  await retorno(T, ligados, ctx);
  await vinculos(T, ligados);
  await u.fechar();
  console.log(falhas ? `${falhas} falha(s)` : 'Tudo certo.');
  process.exitCode = falhas ? 1 : 0;
})().catch(async (e) => { console.error(e.message); await u.fechar(); process.exit(1); });
