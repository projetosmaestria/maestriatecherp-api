// Teste de ponta a ponta da integração Wapstore no demo: API demo + loja simulada (demo/wapstore_simulado.js, porta 3107),
// nada sai da máquina.
// Pré-requisito: a API demo e o simulador no ar e o gerador já rodado (node demo/dados/wapstore.js --limpar). O teste muda
// os dados: rode o gerador de novo depois.
// Rodar: DEMO_API=http://localhost:3030 node demo/testar_wapstore.js
const u = require('./dados/util');
const { URL_LOJA, CODIGOS } = require('./dados/wapstore');
const sim = require('./wapstore_simulado');

const BASE = '/integracao/wapstore';
const { S } = sim;
const simular = async (rota, corpo) => (await fetch(`${URL_LOJA}/_simulador/${rota}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) })).json();
const estado = async () => (await fetch(`${URL_LOJA}/_simulador/estado`)).json();
const naLoja = async (numero) => (await estado()).pedidos.find((p) => p.numeroPedido === Number(numero));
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
  const codigo = `(async () => { const c = await require('./services/integracao/wapstore/configuracao').configuracao(1);
    console.log('R=' + JSON.stringify(await require('./services/integracao/wapstore/retorno').varrer(c))); process.exit(0); })().catch((e) => { console.error(e); process.exit(1); })`;
  const saida = require('child_process').execFileSync(process.execPath, ['-e', codigo], {
    cwd: require('path').join(__dirname, '..'), encoding: 'utf8',
    env: { ...process.env, DB_HOST: process.env.DEMO_DB_HOST || '127.0.0.1', DB_PORT: process.env.DEMO_DB_PORT || '3307', DB_PREFIX: u.PREFIXO, MULTI_EMPRESA: 'N', WAPSTORE_LIBERADO: '' },
  });
  return JSON.parse(saida.split('R=')[1]);
}

async function registro(T, numero) {
  const [r] = await u.sql(`SELECT p.ID id, p.SITUACAO s, p.PEDIDO_ID pedido, p.PENDENCIA pendencia, p.MENSAGEM mensagem, p.NA_FILA na_fila, o.SITUACAO sax, o.FILIAL filial, o.TOTAL_GERAL total, o.WAPSTORE_STATUS_FINAL final,
      o.TRANSPORTADORA transportadora, o.MARKETPLACE_INTERMEDIADOR_ID intermediador, o.CLIENTE cliente, o.VENDEDOR vendedor, TRIM(o.ENDERECO_CLI) endereco, TRIM(o.ID_INTERNA) interna,
      (SELECT COUNT(*) FROM ${T('principal', 'par_orca')} x WHERE x.ORCAMENTO = o.CODIGO) parcelas, (SELECT SUM(x.VALOR) FROM ${T('principal', 'par_orca')} x WHERE x.ORCAMENTO = o.CODIGO) soma,
      (SELECT MIN(x.TIPO_RECEB) FROM ${T('principal', 'par_orca')} x WHERE x.ORCAMENTO = o.CODIGO) tipo
    FROM ${T('principal', 'pedido_wapstore')} p LEFT JOIN ${T('principal', 'cad_orca')} o ON o.CODIGO = p.PEDIDO_ID WHERE p.EMPRESA_ID = 1 AND p.NUMERO = ?`, [String(numero)]);
  return r || null;
}

async function main() {
  const T = u.T;
  await u.prepararApi();
  const sincronizar = (tolerar = false) => u.api('POST', `${BASE}/empresa/1/sincronizar`, {}, { tolerar });
  const enviarFila = () => u.api('POST', `${BASE}/empresa/1/fila/enviar`, {});
  const criados = { notas: [], rastreios: [], reversas: [] };

  // 1. Configuração: nenhum segredo volta nem fica legível no banco
  const conf = await u.api('GET', `${BASE}/empresa/1`);
  const [linha] = await u.sql(`SELECT CREDENCIAIS_WEB c, TOKEN t, SENHA s, AUTHORIZATION_TOKEN a, INTEGRACAO_AUTOMATICA_ATIVA i FROM ${T('principal', 'integracao_wapstore')} WHERE EMPRESA_ID = 1`);
  conferir('a tela nunca recebe o acesso', conf.possui_api_key && conf.possui_secret_key && !/ficticia-demo|ficticio-wapstore|acesso-ficticio/.test(JSON.stringify(conf)), conf);
  conferir('acesso cifrado no banco e colunas do desktop intocadas', linha.c && !/fictici/.test(String(linha.c)) && !linha.t && !linha.s && !linha.a && linha.i === 'N', linha);
  const [log] = await u.sql(`SELECT GROUP_CONCAT(CONCAT_WS(' ', ALTERACOES)) x FROM ${T('xlog', 'log_alteracao')} WHERE TABELA = 'integracao_wapstore'`).catch(() => [{}]);
  conferir('o histórico não guarda as chaves', !/ficticia-demo|ficticio-wapstore/.test(String(log && log.x)));
  conferir('ligar sem vendedor é recusado (422)', await recusado('PUT', `${BASE}/empresa/1`, { vendedor_padrao_id: null }, 422));
  conferir('a mesma situação para pedido e orçamento é recusada (422)', await recusado('PUT', `${BASE}/empresa/1`, { status_orcamento_id: S.APROVADO }, 422));
  conferir('endereço novo sem as chaves é recusado (422)', await recusado('PUT', `${BASE}/empresa/1`, { url: 'http://127.0.0.1:3999' }, 422));
  conferir('testar em endereço novo com as chaves gravadas é recusado (409)', await recusado('POST', `${BASE}/testar`, { empresa_id: 1, url: 'http://127.0.0.1:3999' }, 409));
  const sit = await u.api('GET', `${BASE}/empresa/1/situacoes`);
  conferir('situações vêm da loja', sit.data.length === 6 && sit.data.some((x) => Number(x.id) === S.APROVADO), sit.data);
  const cat = await u.api('GET', `${BASE}/empresa/1/categorias`);
  conferir('categorias vêm com o caminho completo', cat.data.some((c) => c.id === 22 && c.caminho === 'Loja > Ferramentas > Manuais'), cat.data);
  const cod = await u.api('GET', `${BASE}/empresa/1/codigos?codigo_estoque=CODIGO`);
  conferir('a tela sabe quantos códigos do estoque divergem', cod.produtos >= 4 && cod.diferentes >= 4, cod);

  // 2. Pedidos do gerador
  const p1 = await registro(T, 8001);
  conferir('8001 entra como pedido (AI) com o número da loja', p1 && p1.sax === 'AI' && p1.filial === 1 && p1.interna === '8001', p1);
  conferir('8001 em 3 parcelas que fecham com o total (frete incluído)', p1 && p1.parcelas === 3 && Number(p1.soma) === Number(p1.total) && Number(p1.total) === 245.3, p1);
  const p2 = await registro(T, 8002);
  conferir('8002 (boleto pago na 2ª leitura) aprovado, com o tipo padrão e o aviso', p2 && p2.sax === 'AI' && Number(p2.tipo) > 0 && /ligad/i.test(p2.pendencia || ''), p2);
  const p3 = await registro(T, 8003);
  conferir('8003 do marketplace com o intermediador do canal e o desconto', p3 && Number(p3.intermediador) > 0 && Number(p3.intermediador) !== Number(p1.intermediador) && Number(p3.total) === 269, p3);
  const p6 = await registro(T, 8006);
  conferir('8006: o cupom leva o vendedor dele e o desconto', p6 && Number(p6.vendedor) !== Number(p1.vendedor) && Number(p6.total) === 106, p6);
  const p7 = await registro(T, 8007);
  const [kit] = await u.sql(`SELECT COUNT(*) q FROM ${T('principal', 'pro_orca')} WHERE ORCAMENTO = ?`, [p7.pedido]);
  conferir('8007: kit dividido nos itens e fechando com o total da loja', Number(kit.q) === 2 && Number(p7.total) === 154.9 && Number(p7.soma) === 154.9, { kit, p7 });
  const p12 = await registro(T, 8012);
  conferir('8012 cancelado na loja é cancelado no SAX', p12.s === 'C' && p12.sax === 'CA', p12);
  const f0 = (await estado()).fila;
  conferir('só os pedidos não gravados continuam na fila da loja', f0.slice().sort().join() === '8004,8005', f0);

  // 3. Ligar o que falta na própria lista
  const p5 = await registro(T, 8005);
  const d5 = await u.api('GET', `${BASE}/pedidos/${p5.id}`);
  conferir('8005 espera a transportadora e a tela sabe o que falta', p5.s === 'E' && !!d5.falta.transportadora && !d5.falta.intermediador && !d5.falta.produtos.length, d5.falta);
  const [livre] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE IFNULL(ATIVO, 'S') <> 'N' AND IFNULL(WAPSTORE_ID, 0) = 0 ORDER BY CODIGO DESC LIMIT 1`);
  await u.api('POST', `${BASE}/pedidos/${p5.id}/ligar`, { tipo: 'transportadora', codigo: livre.c });
  const p5b = await registro(T, 8005);
  conferir('ligar a transportadora põe o pedido no SAX com ela', p5b.sax === 'AI' && Number(p5b.transportadora) === livre.c, p5b);
  const p4 = await registro(T, 8004);
  const d4 = await u.api('GET', `${BASE}/pedidos/${p4.id}`);
  conferir('8004 espera o produto', p4.s === 'E' && d4.falta.produtos.length === 1, d4.falta);
  const [novo] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_prod')} WHERE IFNULL(ATIVO, 'S') <> 'N' AND IFNULL(GRADE, 0) = 0 AND IFNULL(BLOQ_RECALC, 'N') <> 'S' AND IFNULL(WAPSTORE_ID, 0) = 0 AND IFNULL(INTEGRAR_WAPSTORE, 'N') = 'N' ORDER BY CODIGO DESC LIMIT 1`);
  const pos = d4.falta.produtos[0];
  await u.api('POST', `${BASE}/pedidos/${p4.id}/ligar`, { tipo: 'produto', codigo: novo.c, posicao: pos && pos.posicao ? pos.posicao : pos });
  const p4b = await registro(T, 8004);
  const [it4] = await u.sql(`SELECT MIN(PRODUTO) p, COUNT(*) q FROM ${T('principal', 'pro_orca')} WHERE ORCAMENTO = ?`, [p4b.pedido]);
  conferir('ligar o produto põe o pedido no SAX com ele', p4b.sax === 'AI' && Number(it4.p) === novo.c && Number(it4.q) === 1, { p4b, it4 });
  conferir('depois de gravados, os dois saem da fila da loja', !(await estado()).fila.length, (await estado()).fila);

  // 4. Cliente já cadastrado: só campos vazios; o endereço da entrega fica no pedido
  await u.sql(`UPDATE ${T('publico', 'cad_clie')} SET ENDERECO = 'Rua Antiga do Cadastro', EMAIL = '' WHERE CODIGO = ?`, [p1.cliente]);
  const outro = await simular('pedido', { itens: [{ id: CODIGOS[0], sku: 'X', nome: 'Item', valor: 10, quantidade: 1 }], cliente: { cpfCnpj: sim.cpfFicticio(810008001) }, entrega: { endereco: 'Rua da Entrega', numero: '77' } });
  await sincronizar();
  const pc = await registro(T, outro.numeroPedido);
  const [cli] = await u.sql(`SELECT TRIM(ENDERECO) e, TRIM(EMAIL) m FROM ${T('publico', 'cad_clie')} WHERE CODIGO = ?`, [p1.cliente]);
  conferir('cliente existente: endereço mantido, e-mail vazio preenchido e entrega no pedido', Number(pc.cliente) === Number(p1.cliente) && cli.e === 'Rua Antiga do Cadastro' && /exemplo/.test(cli.m) && /Rua da Entrega/i.test(pc.endereco), { pc, cli });

  // 5. Ler de novo não duplica; pedido que o desktop já importou é adotado
  await simular('pedido/8001', {});
  await sincronizar();
  await u.sql(`DELETE FROM ${T('principal', 'pedido_wapstore')} WHERE ID = ?`, [pc.id]);
  await simular(`pedido/${outro.numeroPedido}`, {});
  await sincronizar();
  const pd = await registro(T, outro.numeroPedido);
  conferir('pedido já importado pelo desktop é adotado', pd && Number(pd.pedido) === Number(pc.pedido), pd);
  const [dup] = await u.sql(`SELECT COUNT(*) q, COUNT(DISTINCT ID_INTERNA) d FROM ${T('principal', 'cad_orca')} WHERE WAPSTORE = 'S'`);
  conferir('ler de novo não duplica nenhum pedido', Number(dup.q) === Number(dup.d), dup);

  // 6. Pela lista, sem a fila da loja, o resultado é o mesmo
  await u.api('PUT', `${BASE}/empresa/1`, { pedido_fila: 'N' });
  const pl = await simular('pedido', { itens: [{ id: CODIGOS[1], sku: 'X', nome: 'Item', valor: 33, quantidade: 1 }] });
  await sincronizar();
  const rl = await registro(T, pl.numeroPedido);
  conferir('pedidos também entram pela lista da loja', rl && rl.sax === 'AI' && Number(rl.total) === 53, rl);
  await u.api('PUT', `${BASE}/empresa/1`, { pedido_fila: 'S' });

  // 7. Cancelado na loja já separado: só avisa
  await u.sql(`UPDATE ${T('principal', 'pro_orca')} SET QTDE_SEPARADA = QUANTIDADE WHERE ORCAMENTO = ?`, [pc.pedido]);
  await u.sql(`UPDATE ${T('principal', 'cad_orca')} SET SIT_SEPAR = 'I' WHERE CODIGO = ?`, [pc.pedido]);
  await simular(`pedido/${outro.numeroPedido}`, { status: S.CANCELADO });
  await simular(`pedido/${pl.numeroPedido}`, { status: S.CANCELADO });
  await sincronizar();
  const x1 = await registro(T, pl.numeroPedido);
  const x2 = await registro(T, outro.numeroPedido);
  conferir('cancelado na loja sem separação: cancelado no SAX', x1.sax === 'CA', x1);
  conferir('cancelado já separado: continua no SAX com o aviso', x2.sax === 'AI' && /cancelado na loja/i.test(`${x2.pendencia} ${x2.mensagem}`), x2);

  // 8. Orçamento alterado no SAX e aprovado na loja: só avisa
  const orc = await simular('pedido', { status: S.AGUARDANDO, itens: [{ id: CODIGOS[2], sku: 'X', nome: 'Item', valor: 50, quantidade: 1 }] });
  await sincronizar();
  const o1 = await registro(T, orc.numeroPedido);
  await u.sql(`UPDATE ${T('principal', 'pro_orca')} SET QUANTIDADE = QUANTIDADE + 1 WHERE ORCAMENTO = ?`, [o1.pedido]);
  await simular(`pedido/${orc.numeroPedido}`, { status: S.APROVADO });
  await sincronizar();
  const o2 = await registro(T, orc.numeroPedido);
  conferir('orçamento alterado no SAX não é aprovado sozinho', o1.sax === 'EA' && o2.sax === 'EA' && /alterado no SAX/.test(o2.pendencia || ''), o2);

  // 9. Acesso vencido renovado; limite de chamadas espera; chaves recusadas não viram "integrado"
  const auths = async () => (await estado()).chamadas.filter((c) => c.rota === 'auth').length;
  await simular('config', { vencerAcesso: true });
  const a0 = await auths();
  await sincronizar();
  conferir('acesso vencido é renovado sozinho', (await auths()) === a0 + 1, { a0, a1: await auths() });
  await simular('config', { falhar429: 1 });
  const r429 = await sincronizar();
  conferir('limite de chamadas da loja: espera e continua', r429 && /lido/.test(r429.message || ''), r429);
  await simular('config', { vencerAcesso: true, recusarChaves: true });
  await u.api('POST', `${BASE}/empresa/1/fila/conferir`, {});
  const [antesFila] = await u.sql(`SELECT COUNT(*) q FROM ${T('principal', 'pendencias_integracao')} WHERE API = 'WAPSTORE' AND EMPRESA_ID = 1`);
  await u.api('POST', `${BASE}/empresa/1/fila/enviar`, {}, { tolerar: true });
  const [depoisFila] = await u.sql(`SELECT COUNT(*) q FROM ${T('principal', 'pendencias_integracao')} WHERE API = 'WAPSTORE' AND EMPRESA_ID = 1`);
  const cr = await u.api('GET', `${BASE}/empresa/1`);
  conferir('loja recusou as chaves: a fila fica inteira', Number(antesFila.q) > 0 && antesFila.q === depoisFila.q, { antesFila, depoisFila });
  conferir('e a tela mostra o acesso recusado', /recus/i.test(cr.situacao_acesso || ''), cr.situacao_acesso);
  await simular('config', { recusarChaves: false });
  await u.api('PUT', `${BASE}/empresa/1`, { api_key: sim.API_KEY, secret_key: sim.SECRET_KEY });
  await enviarFila();
  conferir('chaves informadas de novo: a fila anda', (await u.api('GET', `${BASE}/empresa/1/fila?limit=100`)).data.every((l) => !['ESTOQUE_PRODUTO', 'ESTOQUE', 'PRECO'].includes(l.objeto) || l.resultado));

  // 10. Cadastro novo com foto; a foto antiga só sai depois da nova
  const [semCodigo] = await u.sql(`SELECT p.CODIGO c, TRIM(p.DESCRICAO) d, TRIM(p.NUM_ORIGINAL) sku FROM ${T('publico', 'cad_prod')} p WHERE IFNULL(p.ATIVO, 'S') <> 'N' AND IFNULL(p.GRADE, 0) = 0 AND IFNULL(p.BLOQ_RECALC, 'N') <> 'S'
    AND IFNULL(p.INTEGRAR_WAPSTORE, 'N') = 'N' AND TRIM(IFNULL(p.NUM_ORIGINAL, '')) <> '' AND IFNULL(p.WAPSTORE_ID, 0) = 0 ORDER BY p.CODIGO LIMIT 1`);
  const jpg = (cor) => require('sharp')({ create: { width: 40, height: 40, channels: 3, background: cor } }).jpeg().toBuffer();
  const novaFoto = async (cor) => {
    const form = new FormData();
    form.append('foto', new Blob([await jpg(cor)], { type: 'image/jpeg' }), 'Frente.jpg');
    await u.apiForm(`/produto/${semCodigo.c}/fotos`, form);
    return (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'fotos_prod')} WHERE PRODUTO = ? ORDER BY CODIGO DESC LIMIT 1`, [semCodigo.c]))[0].c;
  };
  const f1 = await novaFoto('#88aacc');
  const vinculo = `${BASE}/vinculos/produto/${semCodigo.c}`;
  await u.api('PUT', vinculo, { integrar: 'S', destacar: 'S', fotos: [f1], empresas: [{ empresa_id: 1, categorias: [{ id: 22, descricao: 'Manuais', principal: 'S' }] }] });
  await u.api('POST', `${vinculo}/enviar`, {});
  await enviarFila(); await enviarFila();
  const v = await u.api('GET', vinculo);
  let loja = await estado();
  const naL = loja.produtos[v.wapstore_id];
  conferir('produto novo é cadastrado e o código da loja fica no vínculo', v.wapstore_id && naL && naL.nome === semCodigo.d && String(naL.idCategoria) === '22', { v, naL });
  conferir('preço e estoque foram à loja', loja.precos[`sku:${semCodigo.sku}`] !== undefined && loja.estoque[`sku:${semCodigo.sku}`] !== undefined, { p: loja.precos, e: loja.estoque });
  conferir('foto enviada', naL && naL.midias.imagens.length === 1, naL && naL.midias);
  const antiga = naL && naL.midias.imagens[0] && naL.midias.imagens[0].id;
  const f2 = await novaFoto('#cc8844');
  await u.api('PUT', vinculo, { fotos: [f2] });
  await simular('config', { apagarFotoFalha: true });
  await u.api('POST', `${vinculo}/enviar`, {});
  await enviarFila();
  loja = await estado();
  conferir('troca de foto: a nova entra antes e, se a loja não apaga a antiga, o produto não fica sem foto', loja.produtos[v.wapstore_id].midias.imagens.length === 2, loja.produtos[v.wapstore_id].midias);
  await simular('config', { apagarFotoFalha: false });
  await u.api('POST', `${vinculo}/enviar`, {});
  await enviarFila();
  loja = await estado();
  const im = loja.produtos[v.wapstore_id].midias.imagens;
  conferir('na tentativa seguinte só a antiga sai', im.length === 1 && im[0].id !== antiga, im);
  for (const f of [f1, f2]) await u.api('DELETE', `/produto/${semCodigo.c}/fotos/${f}`);

  // 11. Sem categoria principal não vai, com o motivo; kit
  const linhas = (await u.api('GET', `${BASE}/empresa/1/fila?limit=100`)).data;
  conferir('produto sem categoria principal fica na fila com o motivo', linhas.some((l) => /categoria principal/i.test(l.resultado || l.mensagem || '')), linhas);
  const [pk] = await u.sql(`SELECT p.CODIGO c FROM ${T('publico', 'cad_padr')} p WHERE p.INTEGRAR_WAPSTORE = 'S' LIMIT 1`);
  if (pk) {
    const comp = await u.sql(`SELECT PROD_SERV c FROM ${T('publico', 'ite_padr')} WHERE PADRONIZADO = ? AND PROD_SERV > 0`, [pk.c]);
    await u.api('POST', `${BASE}/vinculos/padronizado/${pk.c}/enviar`, {});
    await enviarFila();
    conferir('kit sem SKU espera com o motivo', (await u.api('GET', `${BASE}/empresa/1/fila?limit=100`)).data.some((l) => l.objeto === 'PADRONIZADO' && /Identificação 1/.test(l.resultado)));
    await u.sql(`UPDATE ${T('publico', 'cad_padr')} SET NUM_ORIGINAL = 'KIT-TESTE' WHERE CODIGO = ?`, [pk.c]);
    const usados = [];
    for (const c of comp) {
      const [x] = await u.sql(`SELECT IFNULL(WAPSTORE_ID, 0) w FROM ${T('publico', 'cad_prod')} WHERE CODIGO = ?`, [c.c]);
      if (!x.w) { usados.push(c.c); await simular('produto', { id: 600 + usados.length, sku: `COMP-${c.c}`, nome: 'Componente' }); await u.sql(`UPDATE ${T('publico', 'cad_prod')} SET WAPSTORE_ID = ? WHERE CODIGO = ?`, [600 + usados.length, c.c]); }
    }
    await u.api('POST', `${BASE}/vinculos/padronizado/${pk.c}/enviar`, {});
    const rk = await enviarFila();
    await u.sql(`UPDATE ${T('publico', 'cad_padr')} SET NUM_ORIGINAL = '' WHERE CODIGO = ?`, [pk.c]);
    if (usados.length) await u.sql(`UPDATE ${T('publico', 'cad_prod')} SET WAPSTORE_ID = NULL WHERE CODIGO IN (${usados.join(',')})`);
    const vk = await u.api('GET', `${BASE}/vinculos/padronizado/${pk.c}`);
    const lk = (await u.api('GET', `${BASE}/empresa/1/fila?limit=100`)).data.filter((l) => /PADRONIZADO/.test(l.objeto));
    const nk = (await estado()).kits[vk.wapstore_id];
    conferir('kit vai à loja como lista dos produtos dele', nk && JSON.stringify(nk).includes('KIT-TESTE'), { comp, vk, lk, rk });
  }

  // 12. Grade: produto líder e variações
  const [grade] = await u.sql(`SELECT g.CODIGO c, COUNT(p.CODIGO) q FROM ${T('publico', 'grades')} g JOIN ${T('publico', 'cad_prod')} p ON p.GRADE = g.CODIGO AND IFNULL(p.ATIVO, 'S') <> 'N' WHERE IFNULL(g.ATIVO, 'S') <> 'N' AND g.CODIGO = 5 GROUP BY g.CODIGO ORDER BY g.CODIGO LIMIT 1`);
  if (grade) {
    const vg = `${BASE}/vinculos/grade/${grade.c}`;
    await u.api('PUT', vg, { integrar: 'S', destacar: 'S', aplicar_produtos: 'S' });
    await u.sql(`UPDATE ${T('publico', 'grades')} SET NUM_ORIGINAL = 'GR-TESTE' WHERE CODIGO = ?`, [grade.c]);
    await u.api('POST', `${vg}/enviar`, {});
    await enviarFila();
    const motivo = async () => (await u.api('GET', `${BASE}/empresa/1/fila?limit=100`)).data.filter((l) => l.objeto === 'GRADE').map((l) => l.resultado);
    conferir('grade sem categoria no grupo espera com o motivo', /categoria/.test((await motivo()).join()), await motivo());
    await u.sql(`UPDATE ${T('publico', 'cad_pgru')} g JOIN ${T('publico', 'grades')} r ON r.GRUPO = g.CODIGO SET g.WAPSTORE_ID = 23 WHERE r.CODIGO = ?`, [grade.c]);
    await u.api('POST', `${vg}/enviar`, {});
    await enviarFila(); await enviarFila();
    const g1 = await u.api('GET', vg);
    const e = await estado();
    const lider = e.produtos[g1.wapstore_id];
    conferir('grade vira produto líder com uma variação por produto', lider && (lider.atributosSimples || []).length === Number(grade.q), { grade, id: g1.wapstore_id, lider, m: await motivo() });
    const gp = await u.sql(`SELECT CODIGO c, TRIM(NUM_ORIGINAL) s FROM ${T('publico', 'cad_prod')} WHERE GRADE = ? AND IFNULL(ATIVO, 'S') <> 'N'`, [grade.c]);
    conferir('estoque de cada variação vai pelo mesmo SKU do cadastro', gp.every((p) => e.estoque[`sku:${p.s || p.c}`] !== undefined), { gp, estoque: e.estoque });
    await u.sql(`UPDATE ${T('publico', 'grades')} SET NUM_ORIGINAL = '' WHERE CODIGO = ?`, [grade.c]);
  }
  await u.sql(`DELETE FROM ${T('principal', 'pendencias_integracao')} WHERE API = 'WAPSTORE'`);

  // 13. Nota, enviado, rastreio, entrega e postagem reversa
  const chave = `4126${'3'.repeat(40)}`;
  const nf = await u.sql(`INSERT INTO ${T('principal', 'cad_nf')} SET FILIAL = 1, SERIE = 1, NUMERO_NF = 990903, CHAVE_NFE = ?, SITUACAO_NFE = 'A', CANCELADA = 'N', PEDIDO = ?,
    CLI_FOR = 'C', CODIGO_CLI_FOR = ?, VEND1 = 1, DATA_EMISSAO = CURDATE(), TRANSACAO = (SELECT transacao_venda FROM ${T('principal', 'empresa_parametros')} WHERE empresa_id = 1)`, [chave, p1.pedido, p1.cliente]);
  criados.notas.push(nf.insertId);
  const oc = async () => (await estado()).ocorrencias.filter((o) => o.pedido === 8001);
  const v1 = varrer();
  conferir('a rotina acha a nota autorizada do pedido', v1.notas === 1, v1);
  await enviarFila();
  const n1 = await oc();
  conferir('nota informada com a chave e o endereço da API da empresa, e pedido enviado', n1.length === 2 && n1[0].nfeChave === chave && new RegExp(`/nfe/${chave}/pdf$`).test(n1[0].nfeUrl || '') && !/\d+\.\d+\.\d+\.\d+/.test(n1[0].nfeUrl) && (await naLoja(8001)).status.id === S.ENVIADO, n1);
  varrer(); await enviarFila();
  conferir('a nota não é enviada duas vezes', (await oc()).length === 2);
  const rs = await u.sql(`INSERT INTO ${T('principal', 'codigo_rastreamento')} SET COD_ORCAMENTO = ?, COD_NF = ?, COD_RASTREIO = 'FICT789BR', DATA_CADASTRO = NOW(), OBSERVACOES = ''`, [p1.pedido, nf.insertId]);
  criados.rastreios.push(rs.insertId);
  varrer(); await enviarFila();
  conferir('rastreio informado na loja', (await oc()).some((o) => o.codigoRastreio === 'FICT789BR'), await oc());
  await u.sql(`UPDATE ${T('principal', 'codigo_rastreamento')} SET DATA_ENTREGA = NOW() WHERE CODIGO = ?`, [rs.insertId]);
  varrer(); await enviarFila();
  conferir('entrega informada na loja', (await naLoja(8001)).status.id === S.ENTREGUE, await oc());
  const fin = await u.api('POST', `${BASE}/empresa/1/situacao_final`, {});
  conferir('a situação final é marcada no pedido do SAX', (await registro(T, 8001)).final === 'S', fin);
  const rv = await u.sql(`INSERT INTO ${T('principal', 'postagem_reversa_correios')} SET NOTA_FISCAL_ID = ?, E_TICKET = 'REV123456'`, [nf.insertId]).catch((e) => { conferir('postagem reversa gravada para o teste', false, e.message); return null; });
  if (rv) {
    criados.reversas.push(rv.insertId);
    varrer(); await enviarFila();
    conferir('postagem reversa informada na loja', (await oc()).some((o) => o.codigoLogisticaReversa === 'REV123456'), await oc());
  }

  // 14. Recusas e troca de quem processa
  const [lig] = await u.sql(`SELECT CODIGO p FROM ${T('publico', 'cad_prod')} WHERE WAPSTORE_ID = ?`, [CODIGOS[2]]);
  conferir('código de outro produto é recusado (422)', await recusado('PUT', `${BASE}/vinculos/produto/${lig.p}`, { wapstore_id: CODIGOS[0] }, 422), u.falhas.slice(-1)[0]);
  conferir('duas categorias principais são recusadas (422)', await recusado('PUT', `${BASE}/vinculos/produto/${lig.p}`, { empresas: [{ empresa_id: 1, categorias: [{ id: 22, principal: 'S' }, { id: 23, principal: 'S' }] }] }, 422));
  await u.api('PUT', `${BASE}/empresa/1`, { processado_por: 'DESKTOP' });
  conferir('processada pelo desktop: a web não importa (409)', await recusado('POST', `${BASE}/empresa/1/sincronizar`, {}, 409));
  conferir('processada pelo desktop: a web não envia a fila (409)', await recusado('POST', `${BASE}/empresa/1/fila/enviar`, {}, 409));
  await u.api('PUT', `${BASE}/empresa/1`, { processado_por: 'WEB' });

  // Limpeza do que o teste gravou direto no banco
  await u.sql(`DELETE FROM ${T('principal', 'postagem_reversa_correios')} WHERE ID IN (${criados.reversas.join(',') || 0})`);
  await u.sql(`DELETE FROM ${T('principal', 'codigo_rastreamento')} WHERE CODIGO IN (${criados.rastreios.join(',') || 0})`);
  await u.sql(`DELETE FROM ${T('principal', 'cad_nf')} WHERE CODIGO IN (${criados.notas.join(',') || 0})`);
  await u.fechar();
  console.log(falhas ? `\n${falhas} falha(s)` : '\nTudo certo');
  process.exit(falhas ? 1 : 0);
}

main().catch(async (e) => { console.error(e); await u.fechar().catch(() => {}); process.exit(1); });
