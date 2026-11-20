// Teste de ponta a ponta da importação de pedidos do Magento 2 no demo: API demo (3030) + loja simulada (3094), nada sai
// da máquina. Pré-requisito: demo/subir.sh e o gerador (node demo/dados/magento2.js --limpar) já rodados.
// Cria pedidos novos na loja simulada (pago, boleto pendente), importa pela API, confere o cad_orca, paga o boleto,
// cancela o pago, importa de novo (aprova e cancela no SAX) e confere que importar outra vez não duplica nada.
// Rodar: node demo/testar_magento2.js
const u = require('./dados/util');

const URL_LOJA = `http://127.0.0.1:${process.env.PORTA_MAGENTO2 || 3094}`;
const simular = async (rota, corpo) => (await fetch(`${URL_LOJA}${rota}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) })).json();
const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));
let falhas = 0;
function conferir(nome, ok, detalhe = '') {
  console.log(`${ok ? 'ok  ' : 'FALHA'} ${nome}${ok ? '' : ` — ${detalhe}`}`);
  if (!ok) falhas += 1;
}

(async () => {
  await u.prepararApi();
  const T = u.T;
  const pago = await simular('/_simulador/pedido', { state: 'processing', status: 'processing', items: [{ item_id: 1, sku: 'MAG-TEN-003', name: 'Tênis corrida leve', product_type: 'simple', qty_ordered: 1, price: 289, row_total: 289, discount_amount: 0 }], subtotal: 289, discount_amount: 0, shipping_amount: 25, grand_total: 314, total_paid: 314, payment: { method: 'pagarme_pix', additional_information: ['PIX'] } });
  const boleto = await simular('/_simulador/pedido', { state: 'new', status: 'pending', items: [{ item_id: 1, sku: 'MAG-BON-004', name: 'Boné aba curva', product_type: 'simple', qty_ordered: 2, price: 49.5, row_total: 99, discount_amount: 0 }], subtotal: 99, discount_amount: 0, shipping_amount: 0, grand_total: 99, total_paid: 0, payment: { method: 'pagarme_billet', additional_information: ['Boleto'] } });
  await espera(1100);
  const r1 = await u.api('POST', '/integracao/magento2/empresa/1/sincronizar', {});
  conferir('1ª importação lê os pedidos novos', r1.lidos >= 2, JSON.stringify(r1));
  const linha = async (e) => (await u.sql(`SELECT p.SITUACAO s, p.PEDIDO_ID id, p.PENDENCIA pend, o.SITUACAO so, o.TOTAL_GERAL total, o.VALOR_FRETE frete, o.MAGENTO2_ID m2
    FROM ${T('principal', 'pedido_magento2')} p LEFT JOIN ${T('principal', 'cad_orca')} o ON o.CODIGO = p.PEDIDO_ID WHERE p.EMPRESA_ID = 1 AND p.ENTITY_ID = ?`, [e]))[0];
  let a = await linha(pago.entity_id);
  let b = await linha(boleto.entity_id);
  conferir('pago entrou como pedido aprovado (AI) com o frete da loja', a && a.so === 'AI' && Number(a.frete) === 25 && Number(a.m2) === pago.entity_id, JSON.stringify(a));
  conferir('boleto pendente entrou como orçamento (EA)', b && b.so === 'EA', JSON.stringify(b));
  const [{ n: antes }] = await u.sql(`SELECT COUNT(*) n FROM ${T('principal', 'cad_orca')} WHERE MAGENTO2 = 'S'`);

  await simular(`/_simulador/pedido/${boleto.entity_id}`, { state: 'processing', status: 'processing', total_paid: 99 });
  await simular(`/_simulador/pedido/${pago.entity_id}`, { state: 'canceled', status: 'canceled' });
  await espera(1100);
  const r2 = await u.api('POST', '/integracao/magento2/empresa/1/sincronizar', {});
  a = await linha(pago.entity_id);
  b = await linha(boleto.entity_id);
  conferir('2ª importação: boleto pago virou pedido aprovado', b.so === 'AI', JSON.stringify(b));
  conferir('2ª importação: pedido cancelado na loja foi cancelado no SAX', a.so === 'CA' && a.s === 'C', JSON.stringify(a));
  conferir('2ª importação não gravou pedido novo', r2.importados === 0, JSON.stringify(r2));

  const r3 = await u.api('POST', '/integracao/magento2/empresa/1/sincronizar', {});
  const [{ n: depois }] = await u.sql(`SELECT COUNT(*) n FROM ${T('principal', 'cad_orca')} WHERE MAGENTO2 = 'S'`);
  conferir('importar de novo não duplica (idempotente)', Number(depois) === Number(antes) && r3.importados === 0, `${antes} → ${depois}`);

  const lista = await u.api('GET', '/integracao/magento2/pedidos?situacao=E&limit=5');
  conferir('a listagem mostra os pedidos com erro', lista.total >= 1, JSON.stringify(lista.total));
  await u.fechar();
  console.log(falhas ? `${falhas} falha(s)` : 'Tudo certo.');
  process.exitCode = falhas ? 1 : 0;
})().catch(async (e) => { console.error(e.message); await u.fechar(); process.exit(1); });
