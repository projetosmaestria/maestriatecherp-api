// Teste de ponta a ponta da integração SIS eCommerce no demo: API demo + loja simulada (demo/sisecommerce_simulado.js,
// porta 3085), nada sai da máquina.
// Pré-requisito: a API demo e o simulador no ar e o gerador já rodado (node demo/dados/sisecommerce.js --limpar).
// Pedidos: os do gerador (9001 pago com cupom, 9002 orçamento pago depois, 9003 do marketplace, 9004 com SKU sem vínculo);
// um orçamento novo entra como EA e, pago na loja, vira AI no mesmo pedido; ler de novo não duplica.
// Fila: estoque e preço de todos os ligados batem com o SAX na loja; código que a loja não tem fica na fila com o erro.
// Vínculos (Mais ações > SIS eCommerce): ler, 422 do código de outro produto, gravar e "enviar agora".
// Rodar: DEMO_API=http://localhost:3030 node demo/testar_sisecommerce.js
const u = require('./dados/util');
const { URL_LOJA, SKUS, CUPOM, STATUS_PEDIDO, STATUS_ORCAMENTO } = require('./dados/sisecommerce');

const simular = async (rota, corpo) => (await fetch(`${URL_LOJA}${rota}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) })).json();
const estado = async () => (await fetch(`${URL_LOJA}/_simulador/estado`)).json();
let falhas = 0;
function conferir(nome, ok, detalhe = '') {
  console.log(`${ok ? 'ok  ' : 'FALHA'} ${nome}${ok ? '' : ` — ${detalhe}`}`);
  if (!ok) falhas += 1;
}

async function registro(T, numero) {
  const [r] = await u.sql(`SELECT p.SITUACAO s, p.PEDIDO_ID pedido, p.PENDENCIA pendencia, p.MENSAGEM mensagem, o.SITUACAO sax, o.VENDEDOR vendedor,
      o.MARKETPLACE_INTERMEDIADOR_ID intermediador, TRIM(o.ID_INTERNA) interna
    FROM ${T('principal', 'pedido_sisecommerce')} p LEFT JOIN ${T('principal', 'cad_orca')} o ON o.CODIGO = p.PEDIDO_ID
    WHERE p.EMPRESA_ID = 1 AND p.NUMERO = ?`, [String(numero)]);
  return r || null;
}

async function main() {
  const T = u.T;
  await u.prepararApi();
  const sincronizar = () => u.api('POST', '/integracao/sisecommerce/empresa/1/sincronizar', {});

  // 1. Pedidos do gerador
  const p1 = await registro(T, 9001);
  conferir('9001 pago entra como pedido aprovado (AI)', p1 && p1.s === 'I' && p1.sax === 'AI', JSON.stringify(p1));
  const [cupom] = await u.sql(`SELECT VENDEDOR_ID v FROM ${T('principal', 'vendedores_sax_sisecommerce')} WHERE CUPOM = ?`, [CUPOM]).catch(() => []);
  conferir('9001 com cupom fica com o vendedor do cupom', !cupom || (p1 && Number(p1.vendedor) === Number(cupom.v)), JSON.stringify({ p1, cupom }));
  conferir('9001 grava o número da loja no pedido (ID_INTERNA)', p1 && p1.interna === '9001', p1 && p1.interna);
  const p2 = await registro(T, 9002);
  conferir('9002 (orçamento pago na loja) aprovado no SAX', p2 && p2.sax === 'AI', JSON.stringify(p2));
  const p3 = await registro(T, 9003);
  conferir('9003 do marketplace tem o intermediador do canal', p3 && p3.s === 'I' && Number(p3.intermediador) > 0, JSON.stringify(p3));
  const p4 = await registro(T, 9004);
  conferir('9004 com SKU sem vínculo fica com erro e não grava pedido', p4 && p4.s === 'E' && !p4.pedido && /SEM-VINCULO/.test(p4.mensagem || ''), JSON.stringify(p4));

  // 2. Orçamento novo → EA; pago na loja → AI no mesmo pedido; ler de novo não duplica
  const novo = await simular('/_simulador/pedido', { status_codigo: STATUS_ORCAMENTO, pagamento: 12, itens: [{ sku: SKUS[1], nome: 'Item fictício', qtd: 1, valor_unitario: 120 }] });
  await sincronizar();
  const a = await registro(T, novo.id);
  conferir(`${novo.id} aguardando pagamento entra como orçamento (EA)`, a && a.sax === 'EA', JSON.stringify(a));
  await simular(`/_simulador/pedido/${novo.id}`, { status_codigo: STATUS_PEDIDO });
  await sincronizar();
  const b = await registro(T, novo.id);
  conferir(`${novo.id} pago na loja vira pedido aprovado no mesmo cad_orca`, b && a && b.sax === 'AI' && b.pedido === a.pedido, JSON.stringify(b));
  await sincronizar();
  const [dup] = await u.sql(`SELECT COUNT(*) q FROM ${T('principal', 'cad_orca')} WHERE SISECOMMERCE = 'S' AND ID_INTERNA = ?`, [String(novo.id)]);
  conferir('ler de novo não duplica o pedido', Number(dup.q) === 1, dup.q);

  // 3. Fila: estoque e preço na loja
  await u.api('POST', '/integracao/sisecommerce/empresa/1/fila/conferir', {});
  await u.api('POST', '/integracao/sisecommerce/empresa/1/fila/enviar', {});
  const loja = (await estado()).produtos || {};
  conferir('estoque e preço de cada SKU ligado chegaram à loja', SKUS.every((s) => loja[s] && Number.isInteger(loja[s].qtd) && loja[s].qtd >= 0 && Number(loja[s].preco) > 0), JSON.stringify(loja));
  const fila = await u.api('GET', '/integracao/sisecommerce/empresa/1/fila?limit=100');
  const linhas = (fila && (fila.dados || fila.data || fila.linhas)) || [];
  conferir('código que a loja não tem (990001) fica na fila com o erro', linhas.some((l) => /990001/.test(String(l.resultado || l.mensagem || ''))), JSON.stringify(linhas.slice(0, 3)));

  // 4. Vínculos
  const [lig] = await u.sql(`SELECT PRODUTO_ID p FROM ${T('publico', 'produto_sisecommerce_ids')} WHERE EMPRESA_ID = 1 AND SISECOMMERCE_ID = ?`, [SKUS[0]]);
  const [outro] = await u.sql(`SELECT PRODUTO_ID p FROM ${T('publico', 'produto_sisecommerce_ids')} WHERE EMPRESA_ID = 1 AND SISECOMMERCE_ID = ?`, [SKUS[2]]);
  const v = await u.api('GET', `/integracao/sisecommerce/vinculos/produto/${lig.p}`);
  conferir('vínculos do produto mostram o código da loja', JSON.stringify(v).includes(SKUS[0]), JSON.stringify(v).slice(0, 200));
  const usado = await u.api('PUT', `/integracao/sisecommerce/vinculos/produto/${outro.p}`, { empresas: [{ empresa_id: 1, integrar: 'S', codigos: [SKUS[2], SKUS[0]] }] }, { tolerar: true });
  conferir('código de outro produto na mesma empresa é recusado (422)', usado === null && u.falhas.some((f) => / -> 422/.test(f)), u.falhas.slice(-1)[0]);
  const ok = await u.api('PUT', `/integracao/sisecommerce/vinculos/produto/${outro.p}`, { empresas: [{ empresa_id: 1, integrar: 'S', prazo_adicional: 1, codigos: [SKUS[2]] }] });
  conferir('gravar os vínculos', !!ok, JSON.stringify(ok));
  const env = await u.api('POST', `/integracao/sisecommerce/vinculos/produto/${outro.p}/enviar`, {});
  conferir('"enviar agora" põe estoque e preço na fila', !!env, JSON.stringify(env));

  await u.fechar();
  console.log(falhas ? `\n${falhas} falha(s)` : '\nTudo certo');
  process.exit(falhas ? 1 : 0);
}

main().catch(async (e) => { console.error(e); await u.fechar().catch(() => {}); process.exit(1); });
