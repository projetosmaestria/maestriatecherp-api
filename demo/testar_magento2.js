// Teste de ponta a ponta da integração Magento 2 no demo: API demo (3030) + loja simulada (3094), nada sai da máquina.
// Pré-requisito: demo/subir.sh e o gerador (node demo/dados/magento2.js --limpar) já rodados.
// Pedidos (etapa 2): cria pedidos novos na loja simulada (pago, boleto pendente), importa pela API, confere o cad_orca, paga o
// boleto, cancela o pago, importa de novo (aprova e cancela no SAX) e confere que importar outra vez não duplica nada.
// Fila (etapas 3 a 5): estoque e preço de todos os ligados (conferir + enviar) batem com o SAX; um pedido faturado no SAX
// (nota e rastreio fictícios) recebe comentário, fatura e envio com rastreio na loja; um pedido cancelado pela tela de
// Vendas é cancelado na loja; enviar de novo não repete nada.
// Catálogo (etapa 6): o gerador já enviou marcas, categorias, produtos simples com fotos e grades; aqui confere a loja
// contra o SAX, a pendência do grupo gravado pela tela, a troca e a remoção de foto (só a alterada vai), a variação
// desativada que sai do produto configurável, o preço e o estoque das variações e que reenviar não duplica nada.
// Rodar: node demo/testar_magento2.js
const u = require('./dados/util');
const { faturarNoDemo, fotosDemo } = require('./dados/magento2');

const URL_LOJA = `http://127.0.0.1:${process.env.PORTA_MAGENTO2 || 3094}`;
const simular = async (rota, corpo) => (await fetch(`${URL_LOJA}${rota}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) })).json();
const lerLoja = async (rota) => (await fetch(`${URL_LOJA}${rota}`)).json();
const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));
let falhas = 0;
function conferir(nome, ok, detalhe = '') {
  console.log(`${ok ? 'ok  ' : 'FALHA'} ${nome}${ok ? '' : ` — ${detalhe}`}`);
  if (!ok) falhas += 1;
}

async function pedidos(T) {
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
}

async function estoqueEPreco(T) {
  const conf = await u.api('GET', '/integracao/magento2/empresa/1');
  conferir('a integração tem setor de estoque e tabela de preço base (gerador)', conf.setores_estoque.length > 0 && conf.tabelas_preco.some((t) => !t.grupo), JSON.stringify([conf.setores_estoque, conf.tabelas_preco]));
  await u.api('POST', '/integracao/magento2/empresa/1/fila/conferir', {});
  await u.api('POST', '/integracao/magento2/empresa/1/fila/enviar', {});
  const loja = await lerLoja('/_simulador/estado');
  const setor = conf.setores_estoque[0].setor;
  const base = conf.tabelas_preco.find((t) => !t.grupo).tabela;
  const ligados = await u.sql(`SELECT i.PRODUTO_ID p, i.MAGENTO2_ID sku,
      (SELECT SUM(ps.ESTOQUE * IF(ps.FATOR_QTDE > 0, ps.FATOR_QTDE, 1)) FROM ${T('principal', 'prod_setor')} ps WHERE ps.PRODUTO = i.PRODUTO_ID AND ps.SETOR = ? AND ps.LIG_COD_REFERENCIA = 0) estoque,
      (SELECT PRECO FROM ${T('publico', 'prod_tabprecos')} pt WHERE pt.PRODUTO = i.PRODUTO_ID AND pt.TABELA = ? LIMIT 1) preco
    FROM ${T('publico', 'produto_magento2_ids')} i WHERE i.EMPRESA_ID = 1 AND i.MAGENTO2_ID IN ('MAG-CAM-001', 'MAG-CAL-002', 'MAG-TEN-003')`, [setor, base]);
  for (const l of ligados) {
    const e = loja.estoque[l.sku];
    const q = Math.max(0, Math.round(Number(l.estoque || 0) * 10000) / 10000);
    conferir(`estoque do ${l.sku} na loja = saldo do setor ${setor} no SAX (${q})`, e && Math.abs(Number(e.qty) - q) < 0.01 && e.is_in_stock === q > 0, JSON.stringify(e));
    const p = loja.precos.find((x) => x.sku === l.sku);
    conferir(`preço do ${l.sku} na loja = tabela ${base} do SAX`, p && Math.abs(Number(p.price) - Math.round(Number(l.preco) * 100) / 100) < 0.01, `${p && p.price} × ${l.preco}`);
  }
  conferir('preço do grupo de cliente por POST, sem apagar os outros', !loja.chamadas.some((c) => c.rota === 'products/tier-prices' && c.metodo === 'PUT') && loja.precosGrupo.some((g) => g.customer_group === 'Wholesale'), JSON.stringify(loja.precosGrupo.slice(0, 2)));
  const fila = await u.api('GET', '/integracao/magento2/empresa/1/fila?situacao=com_erro,esgotada');
  conferir('SKU que não existe na loja fica na fila com o erro', fila.data.some((l) => l.objeto === 'ESTOQUE_PRODUTO' && /não existe na loja|SKU/.test(l.resultado)), JSON.stringify(fila.contagem));
}

async function retorno(T) {
  const novo = await simular('/_simulador/pedido', { state: 'processing', status: 'processing', items: [{ item_id: 1, sku: 'MAG-MOC-005', name: 'Mochila escolar 20 L', product_type: 'simple', qty_ordered: 1, price: 179, row_total: 179, discount_amount: 0 }], subtotal: 179, discount_amount: 0, shipping_amount: 0, grand_total: 179, total_paid: 179, payment: { method: 'pagarme_pix', additional_information: ['PIX'] } });
  const cancelar = await simular('/_simulador/pedido', { state: 'processing', status: 'processing', items: [{ item_id: 1, sku: 'MAG-GAR-006', name: 'Garrafa térmica 750 ml', product_type: 'simple', qty_ordered: 1, price: 89.9, row_total: 89.9, discount_amount: 0 }], subtotal: 89.9, discount_amount: 0, shipping_amount: 0, grand_total: 89.9, total_paid: 89.9, payment: { method: 'pagarme_pix', additional_information: ['PIX'] } });
  await espera(1100);
  await u.api('POST', '/integracao/magento2/empresa/1/sincronizar', {});
  const pedidoDe = async (e) => Number((await u.sql(`SELECT PEDIDO_ID p FROM ${T('principal', 'pedido_magento2')} WHERE EMPRESA_ID = 1 AND ENTITY_ID = ?`, [e]))[0].p);
  const p1 = await pedidoDe(novo.entity_id);
  const p2 = await pedidoDe(cancelar.entity_id);

  // Faturado no SAX (nota e rastreio fictícios) → comentário, fatura e envio com rastreio na loja
  const numero = 920000 + (novo.entity_id % 10000);
  await faturarNoDemo(p1, { numero, rastreio: `DM${String(novo.entity_id).padStart(9, '0')}BR` });
  const r = await u.api('POST', '/integracao/magento2/empresa/1/fila/enviar', {});
  let s = await lerLoja(`/_simulador/pedido/${novo.entity_id}/situacao`);
  conferir('faturado: comentário com a nota no pedido da loja', s.status_histories.some((h) => h.comment.includes(`nota fiscal ${numero}`)), JSON.stringify(s.status_histories));
  conferir('faturado: fatura (invoice) criada na loja', Number(s.total_invoiced) > 0, JSON.stringify(s));
  conferir('envio com o código de rastreio e a transportadora', s.envios.length === 1 && s.envios[0].tracks.some((t) => t.track_number.startsWith('DM') && t.title), JSON.stringify(s.envios));
  conferir('as chamadas usam o entity_id, nunca o número do pedido (increment_id)', !(await lerLoja('/_simulador/estado')).chamadas.some((c) => c.rota.includes(novo.increment_id)), JSON.stringify(r.itens));

  // Cancelado pela tela de Vendas → cancelado na loja
  await u.api('POST', `/pedidos_venda/${p2}/cancelar`, { motivo: 'Teste de ponta a ponta: cliente desistiu' });
  const [pend] = await u.sql(`SELECT COUNT(*) n FROM ${T('principal', 'pendencias_integracao')} WHERE API = 'MAGENTO2' AND OBJETO = 'STATUS_PEDIDO' AND ID_OBJETO = ?`, [p2]);
  conferir('o cancelamento gerou a pendência STATUS_PEDIDO (sem chamar a loja)', Number(pend.n) === 1, JSON.stringify(pend));
  await u.api('POST', '/integracao/magento2/empresa/1/fila/enviar', {});
  s = await lerLoja(`/_simulador/pedido/${cancelar.entity_id}/situacao`);
  conferir('cancelado no SAX → cancelado na loja', s.state === 'canceled', JSON.stringify(s));

  // Enviar de novo: nada a repetir (notas, rastreios e cancelamentos marcados como avisados)
  const antes = (await lerLoja('/_simulador/estado')).chamadas.length;
  const r2 = await u.api('POST', '/integracao/magento2/empresa/1/fila/enviar', {});
  const novas = (await lerLoja('/_simulador/estado')).chamadas.slice(antes).filter((c) => /comments|invoice|ship|cancel/.test(c.rota));
  conferir('enviar de novo não repete comentário, fatura, envio nem cancelamento', novas.length === 0 && r2.varredura.notas === 0 && r2.varredura.cancelamentos === 0, JSON.stringify([novas, r2.varredura]));

  // Importar depois: o cancelamento visto na loja não volta como pendência
  await espera(1100);
  await u.api('POST', '/integracao/magento2/empresa/1/sincronizar', {});
  const [m] = await u.sql(`SELECT SITUACAO s, IFNULL(PENDENCIA, '') p FROM ${T('principal', 'pedido_magento2')} WHERE EMPRESA_ID = 1 AND ENTITY_ID = ?`, [cancelar.entity_id]);
  conferir('a leitura seguinte vê o pedido cancelado na loja sem pendência', m.s === 'C' && !m.p, JSON.stringify(m));
}

async function catalogo(T) {
  const loja = async () => lerLoja('/_simulador/estado');
  const enviar = async (n = 3) => { let r; for (let i = 0; i < n; i += 1) r = await u.api('POST', '/integracao/magento2/empresa/1/fila/enviar', {}); return r; };
  const attr = (p, c) => ((p.custom_attributes || []).find((a) => a.attribute_code === c) || {}).value;
  // Produto simples enviado pelo gerador: marca, categorias, medidas (altura inclusive), conjunto, fotos
  const [simples] = await u.sql(`SELECT i.PRODUTO_ID p, i.MAGENTO2_ID sku, TRIM(m.DESCRICAO) marca, TRIM(g.NOME) grupo FROM ${T('publico', 'produto_magento2_ids')} i
    JOIN ${T('publico', 'cad_prod')} c ON c.CODIGO = i.PRODUTO_ID JOIN ${T('publico', 'cad_pmar')} m ON m.CODIGO = c.MARCA JOIN ${T('publico', 'cad_pgru')} g ON g.CODIGO = c.GRUPO
    WHERE i.EMPRESA_ID = 1 AND IFNULL(c.GRADE, 0) = 0 AND i.MAGENTO2_ID NOT LIKE 'MAG-%' ORDER BY i.PRODUTO_ID LIMIT 1`);
  conferir('o gerador enviou um produto simples do catálogo', !!simples, 'rode node demo/dados/magento2.js --limpar');
  if (!simples) return;
  let L = await loja();
  const p = L.produtos.find((x) => x.sku === simples.sku);
  conferir(`produto ${simples.sku} na loja com o conjunto da integração (sem 4 fixo) e a altura`, p && p.attribute_set_id === 9 && !!attr(p, 'correios_height'), JSON.stringify(p && { a: p.attribute_set_id, h: attr(p, 'correios_height') }));
  const opcaoMarca = L.atributos.find((a) => a.attribute_code === 'manufacturer').options.find((o) => String(o.value) === String(attr(p, 'manufacturer')));
  conferir('marca do produto = opção do atributo manufacturer com o nome da marca do SAX', opcaoMarca && opcaoMarca.label === simples.marca, JSON.stringify(opcaoMarca));
  const cats = (p.extension_attributes.category_links || []).map((c) => L.categorias.find((x) => x.id === Number(c.category_id)));
  conferir('categoria = grupo do SAX debaixo da categoria raiz', cats[0] && cats[0].name === simples.grupo && cats[0].parent_id === 2, JSON.stringify(cats));
  conferir('fotos: a 1ª é a principal', (L.midias[simples.sku] || [])[0] && L.midias[simples.sku][0].types.includes('image'), JSON.stringify(L.midias[simples.sku]));
  conferir('preço e estoque do SKU novo foram pela fila (etapas 3 e 4)', L.precos.some((x) => x.sku === simples.sku && x.price > 0) && !!L.estoque[simples.sku], JSON.stringify(L.estoque[simples.sku]));

  // Troca uma foto: só ela vai de novo; tira a outra: sai da loja
  const fotosAntes = (L.midias[simples.sku] || []).length;
  const chamadasAntes = L.totalChamadas;
  const novasDesde = (estado, total) => (estado.totalChamadas > total ? estado.chamadas.slice(-(estado.totalChamadas - total)) : []);
  await fotosDemo(simples.p, [[10, 10, 10]]);
  await u.api('POST', `/integracao/magento2/produto/${simples.p}/enviar`, {});
  await enviar(1);
  L = await loja();
  const posts = novasDesde(L, chamadasAntes).filter((c) => c.metodo === 'POST' && c.rota === `products/${simples.sku}/media`);
  conferir('foto alterada: uma só enviada; a que saiu do SAX foi removida da loja', posts.length === 1 && L.midias[simples.sku].length === 1 && fotosAntes >= 1, JSON.stringify([fotosAntes, posts.length, L.midias[simples.sku]]));

  // Grade: configurável com os filhos ativos; variação desativada sai do pai
  const [grade] = await u.sql(`SELECT GRADE_ID g, MAGENTO2_ID sku FROM ${T('publico', 'grade_magento2_ids')} WHERE EMPRESA_ID = 1 AND GRADE_ID = (SELECT CODIGO FROM ${T('publico', 'grades')} WHERE DESCRICAO = 'Luva nitrílica multiuso')`);
  conferir('grade da luva enviada como produto configurável', grade && L.produtos.some((x) => x.sku === grade.sku && x.type_id === 'configurable'), JSON.stringify(grade));
  if (grade) {
    const variacoes = await u.sql(`SELECT c.CODIGO p, i.MAGENTO2_ID sku FROM ${T('publico', 'cad_prod')} c JOIN ${T('publico', 'produto_magento2_ids')} i ON i.PRODUTO_ID = c.CODIGO AND i.EMPRESA_ID = 1
      WHERE c.GRADE = ? AND IFNULL(c.ATIVO, 'S') <> 'N' ORDER BY c.CODIGO`, [grade.g]);
    conferir('todas as variações ativas ligadas ao pai, com opções Cor e Tamanho', (L.filhos[grade.sku] || []).length === variacoes.length && (L.opcoesConfig[grade.sku] || []).length === 2, JSON.stringify([L.filhos[grade.sku], (L.opcoesConfig[grade.sku] || []).map((o) => o.label)]));
    conferir('preço e estoque de cada variação na loja', variacoes.every((v) => L.precos.some((x) => x.sku === v.sku && x.price > 0) && L.estoque[v.sku]), JSON.stringify(variacoes.map((v) => [v.sku, (L.precos.find((x) => x.sku === v.sku) || {}).price])));
    const ultima = variacoes[variacoes.length - 1];
    await u.sql(`UPDATE ${T('publico', 'cad_prod')} SET ATIVO = 'N' WHERE CODIGO = ?`, [ultima.p]);
    try {
      await u.api('POST', `/integracao/magento2/produto/${variacoes[0].p}/enviar`, {});
      await enviar(1);
      L = await loja();
      conferir('variação desativada saiu do produto configurável e ficou desativada na loja', !L.filhos[grade.sku].includes(ultima.sku) && L.produtos.find((x) => x.sku === ultima.sku).status === 2, JSON.stringify(L.filhos[grade.sku]));
    } finally {
      await u.sql(`UPDATE ${T('publico', 'cad_prod')} SET ATIVO = 'S' WHERE CODIGO = ?`, [ultima.p]);
    }
  }

  // Grupo gravado pela tela de Grupos com "Site": pendência GRUPO_PRODUTO do Magento 2, enviada como categoria
  const [g] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_pgru')} WHERE CODIGO NOT IN (SELECT REGISTRO_ID FROM ${T('principal', 'magento2_vinculo')} WHERE OBJETO = 'GRUPO') AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 1`);
  if (g) {
    const atual = await u.api('GET', `/grupo/${g.c}`, undefined, { tolerar: true });
    const dadosGrupo = (atual && (atual.data || atual)) || {};
    await u.api('PUT', `/grupo/${g.c}`, { ...dadosGrupo, no_site: 'S' }, { tolerar: true });
    const [pend] = await u.sql(`SELECT COUNT(*) n FROM ${T('principal', 'pendencias_integracao')} WHERE API = 'MAGENTO2' AND OBJETO = 'GRUPO_PRODUTO' AND ID_OBJETO = ?`, [g.c]);
    conferir('grupo gravado com "Site" gera a pendência GRUPO_PRODUTO do Magento 2', Number(pend.n) === 1, JSON.stringify(pend));
    await enviar(1);
    const [v] = await u.sql(`SELECT MAGENTO2_ID id FROM ${T('principal', 'magento2_vinculo')} WHERE EMPRESA_ID = 1 AND OBJETO = 'GRUPO' AND REGISTRO_ID = ?`, [g.c]);
    conferir('o grupo virou categoria na loja (corpo { category })', v && (await loja()).categorias.some((x) => String(x.id) === String(v.id) && x.parent_id === 2), JSON.stringify(v));
  }

  // Reenviar tudo de novo: nada é criado outra vez
  const antes = (await loja()).totalChamadas;
  await u.api('POST', `/integracao/magento2/produto/${simples.p}/enviar`, {});
  await enviar(2);
  L = await loja();
  const novas = L.totalChamadas > antes ? L.chamadas.slice(-(L.totalChamadas - antes)) : [];
  conferir('reenviar não cria produto, categoria, opção nem foto de novo', !novas.some((c) => c.metodo === 'POST' && /^(products|categories)$|\/options$|\/media$/.test(c.rota)), JSON.stringify(novas.filter((c) => c.metodo === 'POST').map((c) => c.rota)));
  const fila = await u.api('GET', '/integracao/magento2/empresa/1/fila?situacao=catalogo');
  conferir('nenhuma pendência de catálogo parada (só o padronizado fica com o desktop)', fila.contagem.catalogo === 0, JSON.stringify(fila.contagem));
}

(async () => {
  await u.prepararApi();
  const T = u.T;
  await pedidos(T);
  await estoqueEPreco(T);
  await retorno(T);
  await catalogo(T);
  await u.fechar();
  console.log(falhas ? `${falhas} falha(s)` : 'Tudo certo.');
  process.exitCode = falhas ? 1 : 0;
})().catch(async (e) => { console.error(e.message); await u.fechar(); process.exit(1); });
