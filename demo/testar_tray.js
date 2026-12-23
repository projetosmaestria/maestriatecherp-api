// Teste de ponta a ponta da integração Tray no demo: API demo + loja e FTP simulados (demo/tray_simulado.js,
// portas 3105 e 3106), nada sai da máquina.
// Pré-requisito: a API demo e o simulador no ar e o gerador já rodado (node demo/dados/tray.js --limpar). O teste muda
// os dados: rode o gerador de novo depois.
// Rodar: DEMO_API=http://localhost:3030 node demo/testar_tray.js
const u = require('./dados/util');
const { URL_LOJA, CODIGOS, KIT } = require('./dados/tray');
const sim = require('./tray_simulado');

const BASE = '/integracao/tray';
const simular = async (rota, corpo) => (await fetch(`${URL_LOJA}/_simulador/${rota}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) })).json();
const estado = async () => (await fetch(`${URL_LOJA}/_simulador/estado`)).json();
const naLoja = async (numero) => (await estado()).pedidos.find((p) => p.id === String(numero));
let falhas = 0;
function conferir(nome, ok, detalhe = '') {
  console.log(`${ok ? 'ok  ' : 'FALHA'} ${nome}${ok ? '' : ` — ${typeof detalhe === 'string' ? detalhe : JSON.stringify(detalhe)}`}`);
  if (!ok) falhas += 1;
}
const recusado = async (metodo, rota, corpo, status) => {
  const r = await u.api(metodo, rota, corpo, { tolerar: true });
  return r === null && new RegExp(` -> ${status}`).test(u.falhas.slice(-1)[0] || '');
};

/** A varredura da rotina agendada (que não roda no demo), num processo próprio ligado só ao banco demo. */
function varrer() {
  const codigo = `(async () => { const c = await require('./services/integracao/tray/configuracao').configuracao(1);
    console.log('R=' + JSON.stringify(await require('./services/integracao/tray/retorno').varrer(c))); process.exit(0); })().catch((e) => { console.error(e); process.exit(1); })`;
  const saida = require('child_process').execFileSync(process.execPath, ['-e', codigo], {
    cwd: require('path').join(__dirname, '..'), encoding: 'utf8',
    env: { ...process.env, DB_HOST: process.env.DEMO_DB_HOST || '127.0.0.1', DB_PORT: process.env.DEMO_DB_PORT || '3307', DB_PREFIX: u.PREFIXO, MULTI_EMPRESA: 'N', TRAY_LIBERADO: '' },
  });
  return JSON.parse(saida.split('R=')[1]);
}

async function registro(T, numero) {
  const [r] = await u.sql(`SELECT p.ID id, p.SITUACAO s, p.PEDIDO_ID pedido, p.PENDENCIA pendencia, p.MENSAGEM mensagem, p.COMPRA_SITUACAO compra, p.COMPRA_MENSAGEM compra_mensagem, o.SITUACAO sax, o.FILIAL filial, o.TOTAL_GERAL total,
      o.TRANSPORTADORA transportadora, o.MARKETPLACE_INTERMEDIADOR_ID intermediador, o.CLIENTE cliente, TRIM(o.ENDERECO_CLI) endereco, TRIM(o.ID_INTERNA) interna,
      (SELECT COUNT(*) FROM ${T('principal', 'par_orca')} x WHERE x.ORCAMENTO = o.CODIGO) parcelas, (SELECT SUM(x.VALOR) FROM ${T('principal', 'par_orca')} x WHERE x.ORCAMENTO = o.CODIGO) soma,
      (SELECT MIN(x.TIPO_RECEB) FROM ${T('principal', 'par_orca')} x WHERE x.ORCAMENTO = o.CODIGO) tipo
    FROM ${T('principal', 'pedido_tray')} p LEFT JOIN ${T('principal', 'cad_orca')} o ON o.CODIGO = p.PEDIDO_ID WHERE p.EMPRESA_ID = 1 AND p.NUMERO = ?`, [String(numero)]);
  return r || null;
}

async function main() {
  const T = u.T;
  await u.prepararApi();
  const sincronizar = (tolerar = false) => u.api('POST', `${BASE}/empresa/1/sincronizar`, {}, { tolerar });
  const enviarFila = () => u.api('POST', `${BASE}/empresa/1/fila/enviar`, {});
  const criados = { notas: [], rastreios: [] };
  const compras = async (venda) => (await u.sql(`SELECT c.CODIGO c, c.SITUACAO s, c.FORNECEDOR f FROM ${T('principal', 'pedido_compra_automatico')} a JOIN ${T('principal', 'cad_comp')} c ON c.CODIGO = a.PEDIDO_COMPRA_ID WHERE a.PEDIDO_VENDA_ID = ?`, [venda]));

  // 1. Configuração: nenhum segredo volta nem fica legível no banco
  const conf = await u.api('GET', `${BASE}/empresa/1`);
  const [linha] = await u.sql(`SELECT CREDENCIAIS_WEB c, TOKEN t, REFRESH_TOKEN r, CODE_KEY k, INTEGRACAO_AUTOMATICA a FROM ${T('principal', 'integracao_tray')} WHERE EMPRESA_ID = 1`);
  conferir('a tela nunca recebe o acesso', conf.situacao_acesso === 'valido' && !/ficticio-\d|ficticia-\d/.test(JSON.stringify(conf)), conf);
  conferir('acesso cifrado no banco e colunas do desktop intocadas', linha.c && !/ficticio|ficticia/.test(String(linha.c)) && !linha.t && !linha.r && !linha.k && linha.a === 'N', linha);
  conferir('ligar sem vendedor é recusado (422)', await recusado('PUT', `${BASE}/empresa/1`, { vendedor_padrao_id: null }, 422));
  conferir('a mesma situação para pedido e orçamento é recusada (422)', await recusado('PUT', `${BASE}/empresa/1`, { status_orcamento: ['A ENVIAR'] }, 422));
  conferir('código de autorização errado é recusado (409)', await recusado('POST', `${BASE}/empresa/1/autorizar`, { codigo: 'codigo-errado-da-loja' }, 409));
  const sit = await u.api('GET', `${BASE}/empresa/1/situacoes`);
  conferir('situações vêm da loja', sit.data.length === 6 && sit.data.some((x) => x.nome === 'A ENVIAR' || x.situacao === 'A ENVIAR'), sit.data);

  // 2. Pedidos do gerador
  const p1 = await registro(T, 7001);
  conferir('7001 entra como pedido (AI) com o número da loja', p1 && p1.sax === 'AI' && p1.filial === 1 && p1.interna === '7001', p1);
  conferir('7001 em 3 parcelas que fecham com o total (frete incluído)', p1 && p1.parcelas === 3 && Number(p1.soma) === Number(p1.total) && Number(p1.total) === 245.3, p1);
  const c1 = await compras(p1.pedido);
  conferir('7001 gerou um pedido de compra do fornecedor', p1.compra === 'GERADA' && c1.length === 1 && c1[0].s === 'AI', c1);
  const p2 = await registro(T, 7002);
  conferir('7002 (boleto pago na 2ª leitura) aprovado, com o tipo padrão e o aviso', p2 && p2.sax === 'AI' && Number(p2.tipo) > 0 && /sem tipo de recebimento ligado/i.test(p2.pendencia || ''), p2);
  const p3 = await registro(T, 7003);
  conferir('7003 do marketplace com o intermediador do canal e o desconto', p3 && Number(p3.intermediador) > 0 && Number(p3.intermediador) !== Number(p1.intermediador) && Number(p3.total) === 269, p3);
  const p6 = await registro(T, 7006);
  const [kit] = await u.sql(`SELECT COUNT(*) q, MIN(PADRONIZADO) k FROM ${T('principal', 'pro_orca')} WHERE ORCAMENTO = ?`, [p6.pedido]);
  conferir('7006: kit dividido nos itens e fechando com o total da loja', kit.q >= 2 && Number(kit.k) > 0 && Number(p6.total) === 214.9 && Number(p6.soma) === 214.9, { kit, p6 });
  const p12 = await registro(T, 7012);
  conferir('7012 cancelado na loja é cancelado no SAX', p12.s === 'C' && p12.sax === 'CA', p12);

  // 3. Ligar o que falta na própria lista
  const p5 = await registro(T, 7005);
  const d5 = await u.api('GET', `${BASE}/pedidos/${p5.id}`);
  conferir('7005 espera a transportadora e a tela sabe o que falta', p5.s === 'E' && d5.falta.transportadora === true && d5.falta.intermediador === false && !d5.falta.produtos.length, d5.falta);
  const [livre] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO DESC LIMIT 1`);
  await u.api('POST', `${BASE}/pedidos/${p5.id}/ligar`, { tipo: 'transportadora', fornecedor: livre.c });
  const p5b = await registro(T, 7005);
  conferir('ligar a transportadora põe o pedido no SAX com ela', p5b.sax === 'AI' && Number(p5b.transportadora) === livre.c, p5b);
  const p4 = await registro(T, 7004);
  const d4 = await u.api('GET', `${BASE}/pedidos/${p4.id}`);
  conferir('7004 espera o produto', p4.s === 'E' && d4.falta.produtos.length === 1, d4.falta);
  const [novo] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_prod')} WHERE IFNULL(ATIVO, 'S') <> 'N' AND IFNULL(GRADE, 0) = 0 AND CODIGO NOT IN (SELECT PRODUTO_ID FROM ${T('publico', 'produto_tray_ids')}) ORDER BY CODIGO DESC LIMIT 1`);
  await u.api('POST', `${BASE}/pedidos/${p4.id}/ligar`, { tipo: 'produto', produto: novo.c, posicao: d4.falta.produtos[0] });
  const p4b = await registro(T, 7004);
  const [it4] = await u.sql(`SELECT MIN(PRODUTO) p, COUNT(*) q FROM ${T('principal', 'pro_orca')} WHERE ORCAMENTO = ?`, [p4b.pedido]);
  conferir('ligar o produto põe o pedido no SAX com ele', p4b.sax === 'AI' && Number(it4.p) === novo.c && it4.q === 1, { p4b, it4 });

  // 4. Cliente já cadastrado: só campos vazios; o endereço da entrega fica no pedido
  await u.sql(`UPDATE ${T('publico', 'cad_clie')} SET ENDERECO = 'Rua Antiga do Cadastro', EMAIL = '' WHERE CODIGO = ?`, [p1.cliente]);
  const outro = await simular('pedido', { itens: [{ product_id: CODIGOS[0], name: 'Item', price: 10, quantity: 1 }], cliente: { cpf: sim.cpfFicticio(710007001) }, entrega: { address: 'Rua da Entrega', number: '77' } });
  await sincronizar();
  const p7 = await registro(T, outro.id);
  const [cli] = await u.sql(`SELECT TRIM(ENDERECO) e, TRIM(EMAIL) m FROM ${T('publico', 'cad_clie')} WHERE CODIGO = ?`, [p1.cliente]);
  conferir('cliente existente: endereço mantido, e-mail vazio preenchido e entrega no pedido', Number(p7.cliente) === Number(p1.cliente) && cli.e === 'Rua Antiga do Cadastro' && /exemplo/.test(cli.m) && /Rua da Entrega/i.test(p7.endereco), { p7, cli });

  // 5. Ler de novo não duplica pedido nem compra
  await sincronizar();
  const [dup] = await u.sql(`SELECT COUNT(*) q, COUNT(DISTINCT ID_INTERNA) d FROM ${T('principal', 'cad_orca')} WHERE TRAY = 'S'`);
  conferir('ler de novo não duplica nenhum pedido', Number(dup.q) === Number(dup.d), dup);
  conferir('nem o pedido de compra', (await compras(p1.pedido)).length === 1);

  // 6. Pedido que o desktop já importou é adotado, não repetido
  await u.sql(`DELETE FROM ${T('principal', 'pedido_tray')} WHERE ID = ?`, [p7.id]);
  await sincronizar();
  const pd = await registro(T, outro.id);
  conferir('pedido já importado pelo desktop é adotado', pd && Number(pd.pedido) === Number(p7.pedido), pd);

  // 7. Compra com erro: o pedido de venda fica, o motivo aparece e a nova tentativa gera sem duplicar
  const [forn] = await u.sql(`SELECT f.CODIGO c FROM ${T('publico', 'cad_forn')} f JOIN ${T('publico', 'cad_prod')} p ON p.FORNECEDOR_COMPRA_AUTOMATICA_ID = f.CODIGO LIMIT 1`);
  await u.sql(`UPDATE ${T('publico', 'cad_forn')} SET ATIVO = 'N' WHERE CODIGO = ?`, [forn.c]);
  const semCompra = await simular('pedido', { itens: [{ product_id: CODIGOS[1], name: 'Item', price: 50, quantity: 1 }] });
  await sincronizar();
  const e1 = await registro(T, semCompra.id);
  conferir('compra que falha não impede o pedido e mostra o motivo', e1.sax === 'AI' && e1.compra === 'ERRO' && /Fornecedor/.test(e1.compra_mensagem || ''), e1);
  await u.sql(`UPDATE ${T('publico', 'cad_forn')} SET ATIVO = 'S' WHERE CODIGO = ?`, [forn.c]);
  await u.api('POST', `${BASE}/pedidos/${e1.id}/compra`, {});
  const e2 = await registro(T, semCompra.id);
  conferir('gerar de novo cria a compra', e2.compra === 'GERADA' && (await compras(e2.pedido)).length === 1, e2);
  await u.api('POST', `${BASE}/pedidos/${e1.id}/compra`, {}, { tolerar: true });
  conferir('gerar mais uma vez não duplica', (await compras(e2.pedido)).length === 1);

  // 8. Cancelado na loja: com compra, o pedido é cancelado e a compra fica; separado, só avisa
  await simular(`pedido/${semCompra.id}`, { status: 'CANCELADO' });
  await u.sql(`UPDATE ${T('principal', 'pro_orca')} SET QTDE_SEPARADA = QUANTIDADE WHERE ORCAMENTO = ?`, [p7.pedido]);
  await u.sql(`UPDATE ${T('principal', 'cad_orca')} SET SIT_SEPAR = 'I' WHERE CODIGO = ?`, [p7.pedido]);
  await simular(`pedido/${outro.id}`, { status: 'CANCELADO' });
  await sincronizar();
  const x1 = await registro(T, semCompra.id);
  const x2 = await registro(T, outro.id);
  conferir('cancelado com compra: venda cancelada, compra mantida e aviso', x1.sax === 'CA' && (await compras(x1.pedido))[0].s === 'AI' && /compra/i.test(`${x1.pendencia} ${x1.mensagem}`), x1);
  conferir('cancelado já separado: continua no SAX com o aviso', x2.sax === 'AI' && /cancelado na loja/i.test(`${x2.pendencia} ${x2.mensagem}`), x2);

  // 9. Orçamento alterado no SAX e aprovado na loja: só avisa
  const orc = await simular('pedido', { status: 'AGUARDANDO PAGAMENTO', itens: [{ product_id: CODIGOS[2], name: 'Item', price: 50, quantity: 1 }] });
  await sincronizar();
  const o1 = await registro(T, orc.id);
  await u.sql(`UPDATE ${T('principal', 'pro_orca')} SET QUANTIDADE = QUANTIDADE + 1 WHERE ORCAMENTO = ?`, [o1.pedido]);
  await simular(`pedido/${orc.id}`, { status: 'A ENVIAR' });
  await sincronizar();
  const o2 = await registro(T, orc.id);
  conferir('orçamento alterado no SAX não é aprovado sozinho', o1.sax === 'EA' && o2.sax === 'EA' && /alterado no SAX/.test(o2.pendencia || ''), o2);

  // 10. Acesso vencido é renovado sozinho; limite de chamadas espera e segue
  await simular('config', { vencerAcesso: true });
  const antesAuth = (await estado()).chamadas.filter((c) => c.rota === 'auth').length;
  await sincronizar();
  conferir('acesso vencido é renovado sozinho', (await estado()).chamadas.filter((c) => c.rota === 'auth').length === antesAuth + 1);
  await simular('config', { falhar429: 1 });
  const r429 = await sincronizar();
  conferir('limite de chamadas da loja: espera e continua', r429 && /lido/.test(r429.message || ''), r429);

  // 11. Fila: cadastro novo, código gravado, fotos, estoque e preço
  const [lig] = await u.sql(`SELECT PRODUTO_ID p FROM ${T('publico', 'produto_tray_ids')} WHERE EMPRESA_ID = 1 AND TRAY_ID = ?`, [CODIGOS[2]]);
  const [semCodigo] = await u.sql(`SELECT p.CODIGO c, TRIM(p.DESCRICAO) d FROM ${T('publico', 'cad_prod')} p WHERE IFNULL(p.ATIVO, 'S') <> 'N' AND IFNULL(p.GRADE, 0) = 0 AND IFNULL(p.BLOQ_RECALC, 'N') <> 'S'
    AND p.CODIGO NOT IN (SELECT PRODUTO_ID FROM ${T('publico', 'produto_tray_filial')}) ORDER BY p.CODIGO LIMIT 1`);
  const jpg = await require('sharp')({ create: { width: 40, height: 40, channels: 3, background: '#88aacc' } }).jpeg().toBuffer();
  const form = new FormData();
  form.append('foto', new Blob([jpg], { type: 'image/jpeg' }), 'Frente azul.jpg');
  await u.apiForm(`/produto/${semCodigo.c}/fotos`, form);
  const [gravada] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'fotos_prod')} WHERE PRODUTO = ? ORDER BY CODIGO DESC LIMIT 1`, [semCodigo.c]);
  await u.api('PUT', `${BASE}/vinculos/produto/${semCodigo.c}`, { empresas: [{ empresa_id: 1, integrar: 'S', ativo: 'S', codigos: [] }] });
  const env = await u.api('POST', `${BASE}/vinculos/produto/${semCodigo.c}/enviar`, {});
  await enviarFila();
  await enviarFila();
  const [codNovo] = await u.sql(`SELECT TRAY_ID t FROM ${T('publico', 'produto_tray_ids')} WHERE EMPRESA_ID = 1 AND PRODUTO_ID = ?`, [semCodigo.c]);
  const loja = await estado();
  conferir('produto novo é cadastrado e o código da loja fica no vínculo', codNovo && loja.produtos[codNovo.t] && loja.produtos[codNovo.t].name === semCodigo.d, { env, codNovo });
  conferir('preço e estoque foram à loja', codNovo && Number(loja.produtos[codNovo.t].price) > 0 && loja.produtos[codNovo.t].stock !== undefined, codNovo && loja.produtos[codNovo.t]);
  const imagens = codNovo && loja.imagens[`products/${codNovo.t}`];
  const urlFoto = imagens && imagens.picture_source_1;
  const foto = urlFoto ? await fetch(urlFoto) : null;
  conferir('foto enviada por endereço que a loja consegue baixar sem login', foto && foto.status === 200 && /image/.test(foto.headers.get('content-type')), { imagens, status: foto && foto.status });
  const falsa = urlFoto ? await fetch(urlFoto.replace(/-[^-]+(\.\w+)$/, '-0000000000$1')) : null;
  conferir('endereço de foto adivinhado não abre', falsa && falsa.status === 404, falsa && falsa.status);
  await u.api('DELETE', `/produto/${semCodigo.c}/fotos/${gravada.c}`);
  conferir('saldo fixo respeitado', Number(loja.produtos[CODIGOS[2]].stock) === 10, loja.produtos[CODIGOS[2]]);
  const linhas = (await u.api('GET', `${BASE}/empresa/1/fila?limit=100`)).data;
  conferir('código que a loja não tem fica na fila com o motivo', linhas.some((l) => /9999/.test(l.resultado || l.mensagem || '')), linhas);

  // 12. Grade: pai e variações
  const [grade] = await u.sql(`SELECT g.CODIGO c, COUNT(p.CODIGO) q FROM ${T('publico', 'grades')} g JOIN ${T('publico', 'cad_prod')} p ON p.GRADE = g.CODIGO AND IFNULL(p.ATIVO, 'S') <> 'N' WHERE IFNULL(g.ATIVO, 'S') <> 'N' GROUP BY g.CODIGO HAVING q BETWEEN 2 AND 8 ORDER BY g.CODIGO LIMIT 1`);
  if (grade) {
    await u.api('PUT', `${BASE}/vinculos/grade/${grade.c}`, { aplicar_produtos: 'S', empresas: [{ empresa_id: 1, integrar: 'S', ativo: 'S', codigos: [] }] });
    await u.api('POST', `${BASE}/vinculos/grade/${grade.c}/enviar`, {});
    const rg = await enviarFila();
    const g = await estado();
    const [gl] = await u.sql(`SELECT TRAY_ID t FROM ${T('publico', 'grade_tray_ids')} WHERE GRADE_ID = ? AND EMPRESA_ID = 1`, [grade.c]);
    const variacoes = Object.values(g.variacoes).filter((v) => gl && Number(v.product_id) === Number(gl.t));
    conferir('grade vira produto pai e cada produto uma variação dele', gl && g.produtos[gl.t] && variacoes.length === Number(grade.q), { grade, gl, variacoes: variacoes.length, itens: rg.itens });
  }
  await u.sql(`DELETE FROM ${T('principal', 'pendencias_integracao')} WHERE API = 'TRAY'`);

  // 13. Nota, situação enviado e rastreio
  const chave = `4126${'2'.repeat(40)}`;
  const nf = await u.sql(`INSERT INTO ${T('principal', 'cad_nf')} SET FILIAL = 1, SERIE = 1, NUMERO_NF = 990902, CHAVE_NFE = ?, SITUACAO_NFE = 'A', CANCELADA = 'N', PEDIDO = ?,
    CLI_FOR = 'C', CODIGO_CLI_FOR = ?, VEND1 = 1, DATA_EMISSAO = CURDATE(), TRANSACAO = (SELECT transacao_venda FROM ${T('principal', 'empresa_parametros')} WHERE empresa_id = 1)`, [chave, p1.pedido, p1.cliente]);
  criados.notas.push(nf.insertId);
  await u.sql(`INSERT INTO ${T('principal', 'xml_fatur')} SET FATUR = ?, XML_NFE = '<nfeProc>ficticio</nfeProc>'`, [nf.insertId]);
  const v1 = varrer();
  conferir('a rotina acha a nota autorizada do pedido', v1.notas === 1, v1);
  await enviarFila();
  const n1 = (await estado()).notas;
  conferir('nota informada na loja e pedido marcado como enviado', n1.length === 1 && n1[0].key === chave && n1[0].pedido === '7001' && (await naLoja(7001)).status === 'ENVIADO', { n1, loja: await naLoja(7001) });
  varrer(); await enviarFila();
  conferir('a nota não é enviada duas vezes', (await estado()).notas.length === 1);
  const rs = await u.sql(`INSERT INTO ${T('principal', 'codigo_rastreamento')} SET COD_ORCAMENTO = ?, COD_NF = ?, COD_RASTREIO = 'FICT456BR', DATA_CADASTRO = NOW(), OBSERVACOES = ''`, [p1.pedido, nf.insertId]);
  criados.rastreios.push(rs.insertId);
  varrer(); await enviarFila();
  conferir('rastreio informado na loja', (await naLoja(7001)).sending_code === 'FICT456BR', await naLoja(7001));

  // 14. Recusas e troca de quem processa
  conferir('código de outro produto é recusado (422)', await recusado('PUT', `${BASE}/vinculos/produto/${lig.p}`, { empresas: [{ empresa_id: 1, integrar: 'S', ativo: 'S', codigos: [CODIGOS[0]] }] }, 422), u.falhas.slice(-1)[0]);
  conferir('código do kit em produto é recusado (422)', await recusado('PUT', `${BASE}/vinculos/produto/${lig.p}`, { empresas: [{ empresa_id: 1, integrar: 'S', ativo: 'S', codigos: [KIT] }] }, 422), u.falhas.slice(-1)[0]);
  await u.api('PUT', `${BASE}/empresa/1`, { processado_por: 'DESKTOP' });
  conferir('processada pelo desktop: a web não importa (409)', await recusado('POST', `${BASE}/empresa/1/sincronizar`, {}, 409));
  conferir('processada pelo desktop: a web não envia a fila (409)', await recusado('POST', `${BASE}/empresa/1/fila/enviar`, {}, 409));
  await u.api('PUT', `${BASE}/empresa/1`, { processado_por: 'WEB' });
  conferir('de volta à web o acesso precisa de novo código', (await u.api('GET', `${BASE}/empresa/1`)).situacao_acesso === 'sem_acesso');
  await u.api('POST', `${BASE}/empresa/1/autorizar`, { codigo: sim.CODIGO });

  // Limpeza do que o teste gravou direto no banco
  await u.sql(`DELETE FROM ${T('principal', 'codigo_rastreamento')} WHERE CODIGO IN (${criados.rastreios.join(',') || 0})`);
  await u.sql(`DELETE FROM ${T('principal', 'xml_fatur')} WHERE FATUR IN (${criados.notas.join(',') || 0})`);
  await u.sql(`DELETE FROM ${T('principal', 'cad_nf')} WHERE CODIGO IN (${criados.notas.join(',') || 0})`);
  await u.fechar();
  console.log(falhas ? `\n${falhas} falha(s)` : '\nTudo certo');
  process.exit(falhas ? 1 : 0);
}

main().catch(async (e) => { console.error(e); await u.fechar().catch(() => {}); process.exit(1); });
