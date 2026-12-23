// Teste de ponta a ponta da integração Commerceplus no demo: API demo + loja e FTP simulados (demo/commerceplus_simulado.js,
// portas 3079 e 3080), nada sai da máquina.
// Pré-requisito: a API demo e o simulador no ar e o gerador já rodado (node demo/dados/commerceplus.js --limpar). O teste muda
// os dados: rode o gerador de novo depois.
// Rodar: DEMO_API=http://localhost:3030 node demo/testar_commerceplus.js
const u = require('./dados/util');
const { URL_LOJA, SKUS } = require('./dados/commerceplus');
const sim = require('./commerceplus_simulado');

const BASE = '/integracao/commerceplus';
const simular = async (rota, corpo) => (await fetch(`${URL_LOJA}/_simulador/${rota}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) })).json();
const estado = async () => (await fetch(`${URL_LOJA}/_simulador/estado`)).json();
const naLoja = async (numero) => (await estado()).pedidos.find((p) => p.idpedido === String(numero));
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
  const codigo = `(async () => { const c = await require('./services/integracao/commerceplus/configuracao').configuracao(1);
    console.log('R=' + JSON.stringify(await require('./services/integracao/commerceplus/retorno').varrer(c))); process.exit(0); })().catch((e) => { console.error(e); process.exit(1); })`;
  const saida = require('child_process').execFileSync(process.execPath, ['-e', codigo], {
    cwd: require('path').join(__dirname, '..'), encoding: 'utf8',
    env: { ...process.env, DB_HOST: process.env.DEMO_DB_HOST || '127.0.0.1', DB_PORT: process.env.DEMO_DB_PORT || '3307', DB_PREFIX: u.PREFIXO, MULTI_EMPRESA: 'N', COMMERCEPLUS_LIBERADO: '' },
  });
  return JSON.parse(saida.split('R=')[1]);
}

async function registro(T, numero) {
  const [r] = await u.sql(`SELECT p.ID id, p.SITUACAO s, p.PEDIDO_ID pedido, p.PENDENCIA pendencia, p.MENSAGEM mensagem, o.SITUACAO sax, o.FILIAL filial, o.TOTAL_GERAL total,
      o.TRANSPORTADORA transportadora, o.MARKETPLACE_INTERMEDIADOR_ID intermediador, o.CLIENTE cliente, TRIM(o.ENDERECO_CLI) endereco, TRIM(o.ID_INTERNA) interna,
      (SELECT COUNT(*) FROM ${T('principal', 'par_orca')} x WHERE x.ORCAMENTO = o.CODIGO) parcelas, (SELECT SUM(x.VALOR) FROM ${T('principal', 'par_orca')} x WHERE x.ORCAMENTO = o.CODIGO) soma,
      (SELECT MIN(x.TIPO_RECEB) FROM ${T('principal', 'par_orca')} x WHERE x.ORCAMENTO = o.CODIGO) tipo
    FROM ${T('principal', 'pedido_commerceplus')} p LEFT JOIN ${T('principal', 'cad_orca')} o ON o.CODIGO = p.PEDIDO_ID WHERE p.EMPRESA_ID = 1 AND p.NUMERO = ?`, [String(numero)]);
  return r || null;
}

async function main() {
  const T = u.T;
  await u.prepararApi();
  const sincronizar = () => u.api('POST', `${BASE}/empresa/1/sincronizar`, {});
  const enviarFila = () => u.api('POST', `${BASE}/empresa/1/fila/enviar`, {});
  const criados = { notas: [], rastreios: [] };

  // 1. Configuração: o acesso não volta e não fica legível no banco
  const conf = await u.api('GET', `${BASE}/empresa/1`);
  conferir('a tela nunca recebe as senhas', conf.possui_senha && conf.possui_ftp_senha && !JSON.stringify(conf).includes(sim.SENHA) && !JSON.stringify(conf).includes(sim.FTP_SENHA));
  const [linha] = await u.sql(`SELECT CREDENCIAIS_WEB c, PASSWORD s, INTEGRACAO_AUTOMATICA a FROM ${T('principal', 'integracao_commerceplus')} WHERE EMPRESA_ID = 1`);
  conferir('acesso cifrado no banco, coluna do desktop intocada e automática do desktop desligada', linha.c && !String(linha.c).includes(sim.SENHA) && !linha.s && linha.a === 'N', linha);
  conferir('ligar sem vendedor é recusado (422)', await recusado('PUT', `${BASE}/empresa/1`, { vendedor_padrao_id: null }, 422));
  conferir('CNPJ de instituição inválido é recusado (422)', await recusado('PUT', `${BASE}/empresa/1/pagamentos`, { formas: [{ forma: '11111111111111', tipo_recebimento_id: 1 }] }, 422));

  // 2. Pedidos do gerador
  const p1 = await registro(T, 9001);
  conferir('9001 aprovado entra como pedido (AI) na empresa da integração, com o número da loja', p1 && p1.sax === 'AI' && p1.filial === 1 && p1.interna === '9001', p1);
  conferir('9001 em 3 parcelas que fecham com o total', p1 && p1.parcelas === 3 && Number(p1.soma) === Number(p1.total) && Number(p1.total) === 245.3, p1);
  const p2 = await registro(T, 9002);
  conferir('9002 (boleto pago na 2ª leitura) aprovado no SAX, com o tipo padrão e o aviso', p2 && p2.sax === 'AI' && Number(p2.tipo) > 0 && /sem tipo de recebimento ligado/i.test(p2.pendencia || ''), p2);
  const p3 = await registro(T, 9003);
  conferir('9003 do marketplace com o intermediador do canal e o desconto no total', p3 && Number(p3.intermediador) > 0 && Number(p3.intermediador) !== Number(p1.intermediador) && Number(p3.total) === 269, p3);
  const p4 = await registro(T, 9004);
  conferir('9004 com SKU sem ligação espera na lista', p4 && p4.s === 'E' && !p4.pedido && /SEM-VINCULO/.test(p4.mensagem || ''), p4);

  // 3. Ligar a transportadora na própria lista
  const p5 = await registro(T, 9005);
  const d5 = await u.api('GET', `${BASE}/pedidos/${p5.id}`);
  conferir('9005 espera a transportadora e a tela sabe o que falta', p5.s === 'E' && d5.falta.transportadora === true && d5.falta.intermediador === false, d5.falta);
  const [ocupada] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE TRIM(COMMERCEPLUS_ID) = ?`, [sim.FRETES.economico]);
  conferir('transportadora que já tem outro tipo de frete é recusada (409)', await recusado('POST', `${BASE}/pedidos/${p5.id}/ligar`, { tipo: 'transportadora', fornecedor: ocupada.c }, 409));
  const [livre] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE IFNULL(COMMERCEPLUS_ID, '') = '' AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO DESC LIMIT 1`);
  await u.api('POST', `${BASE}/pedidos/${p5.id}/ligar`, { tipo: 'transportadora', fornecedor: livre.c });
  const p5b = await registro(T, 9005);
  conferir('ligar a transportadora põe o pedido no SAX com ela', p5b.sax === 'AI' && Number(p5b.transportadora) === livre.c, p5b);

  // 4. Cliente já cadastrado: só campos vazios; o endereço da entrega fica no pedido
  await u.sql(`UPDATE ${T('publico', 'cad_clie')} SET ENDERECO = 'Rua Antiga do Cadastro', EMAIL = '' WHERE CODIGO = ?`, [p1.cliente]);
  const cpf = sim.cpfFicticio(700009001);
  const outro = await simular('pedido', { itens: [{ sku: SKUS[0], descricao: 'Item', precounit: 10, qtd: 1 }], cliente: { cpf } });
  await sincronizar();
  const p6 = await registro(T, outro.idpedido);
  const [cli] = await u.sql(`SELECT TRIM(ENDERECO) e, TRIM(EMAIL) m FROM ${T('publico', 'cad_clie')} WHERE CODIGO = ?`, [p1.cliente]);
  conferir('cliente existente: endereço mantido, e-mail vazio preenchido e entrega no pedido', Number(p6.cliente) === Number(p1.cliente) && cli.e === 'Rua Antiga do Cadastro' && /exemplo/.test(cli.m) && p6.endereco !== cli.e, { p6, cli });

  // 5. Ler de novo não duplica; 407 não perde pedidos (o tempo de espera não é testado aqui)
  await sincronizar();
  const [dup] = await u.sql(`SELECT COUNT(*) q, COUNT(DISTINCT ID_INTERNA) d FROM ${T('principal', 'cad_orca')} WHERE COMMERCEPLUS = 'S'`);
  conferir('ler de novo não duplica nenhum pedido', Number(dup.q) === Number(dup.d), dup);

  // 6. Pedido que o desktop já importou (filial 0) é adotado, não repetido
  await u.sql(`UPDATE ${T('principal', 'cad_orca')} SET FILIAL = 0 WHERE CODIGO = ?`, [p6.pedido]);
  await u.sql(`DELETE FROM ${T('principal', 'pedido_commerceplus')} WHERE ID = ?`, [p6.id]);
  await sincronizar();
  const pd = await registro(T, outro.idpedido);
  conferir('pedido já importado pelo desktop é adotado', Number(pd.pedido) === Number(p6.pedido) && pd.filial === 0, pd);

  // 7. Orçamento alterado no SAX e aprovado na loja: só avisa
  const orc = await simular('pedido', { status: 'aguardando', itens: [{ sku: SKUS[1], descricao: 'Item', precounit: 50, qtd: 1 }] });
  await sincronizar();
  const o1 = await registro(T, orc.idpedido);
  await u.sql(`UPDATE ${T('principal', 'pro_orca')} SET QUANTIDADE = QUANTIDADE + 1 WHERE ORCAMENTO = ?`, [o1.pedido]);
  await simular(`pedido/${orc.idpedido}`, { status: 'aprovado' });
  await sincronizar();
  const o2 = await registro(T, orc.idpedido);
  conferir('orçamento alterado no SAX não é aprovado sozinho', o1.sax === 'EA' && o2.sax === 'EA' && /alterado no SAX/.test(o2.pendencia || ''), o2);

  // 8. Cancelado na loja: só avisa
  await simular('pedido/9011', { status: 'cancelado' });
  await sincronizar();
  const c1 = await registro(T, 9011);
  conferir('pedido cancelado na loja continua no SAX com o aviso', c1.sax === 'AI' && /cancelado na loja/.test(c1.pendencia || ''), c1);

  // 9. Fila: cadastro com fotos no FTP, produto que já existe, estoque e preço
  const [lig] = await u.sql(`SELECT PRODUTO_ID p FROM ${T('publico', 'produto_commerceplus_ids')} WHERE EMPRESA_ID = 1 AND COMMERCEPLUS_ID = ?`, [SKUS[2]]);
  const jpg = await require('sharp')({ create: { width: 40, height: 40, channels: 3, background: '#88aacc' } }).jpeg().toBuffer();
  const form = new FormData();
  form.append('foto', new Blob([jpg], { type: 'image/jpeg' }), 'Frente azul.jpg');
  await u.apiForm(`/produto/${lig.p}/fotos`, form);
  const [gravada] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'fotos_prod')} WHERE PRODUTO = ? ORDER BY CODIGO DESC LIMIT 1`, [lig.p]);
  await u.api('PUT', `${BASE}/vinculos/produto/${lig.p}`, { empresas: [{ empresa_id: 1, integrar: 'S', ativo: 'S', codigos: [SKUS[2], 'CP-NOVO'] }] });
  const env = await u.api('POST', `${BASE}/vinculos/produto/${lig.p}/enviar`, {});
  conferir('"enviar agora" põe cadastro, estoque e preço na fila', env && env.empresas[0].cadastro === 1 && env.empresas[0].preco === 1, env);
  const r9 = await enviarFila();
  const item = r9.itens.find((i) => i.objeto === 'PRODUTO' && i.id_objeto === lig.p);
  conferir('SKU novo é cadastrado e o que já existe só atualiza preço e estoque, com o aviso', item && item.ok && /cadastrado na loja \(CP-NOVO\)/.test(item.mensagem) && /CP-1003 já existe na loja/.test(item.mensagem), item);
  const loja = (await estado()).produtos;
  const f = await require('../services/integracao/commerceplus/ftp').conectar(`127.0.0.1:${process.env.PORTA_COMMERCEPLUS_FTP || 3080}`, { usuario: sim.FTP_USUARIO, senha: sim.FTP_SENHA });
  const arquivos = await f.listar();
  await f.sair();
  conferir('foto do produto no FTP e no cadastro da loja', arquivos.includes('CP-NOVO-Frente--azul.jpg') && JSON.stringify(loja['CP-NOVO'].fotos || []).includes('https://fotos.exemplo.com.br/loja/CP-NOVO-Frente--azul.jpg'), { arquivos, fotos: (loja['CP-NOVO'] || {}).fotos });
  await u.api('DELETE', `/produto/${lig.p}/fotos/${gravada.c}`);
  conferir('estoque e preço batem na loja', loja['CP-NOVO'] && Number(loja['CP-NOVO'].preco) > 0 && loja[SKUS[2]].quantity !== undefined, loja['CP-NOVO']);
  const linhas = (await u.api('GET', `${BASE}/empresa/1/fila?limit=100`)).data;
  conferir('SKU que a loja não tem fica na fila com o motivo', linhas.some((l) => /CP-9999/.test(l.resultado)), linhas);

  await u.sql(`DELETE FROM ${T('principal', 'pendencias_integracao')} WHERE API = 'COMMERCEPLUS'`);

  // 10. Nota, XML (desligado e ligado), rastreio e entrega
  const chave = `4126${'1'.repeat(40)}`;
  const nf = await u.sql(`INSERT INTO ${T('principal', 'cad_nf')} SET FILIAL = 1, SERIE = 1, NUMERO_NF = 990901, CHAVE_NFE = ?, SITUACAO_NFE = 'A', CANCELADA = 'N', PEDIDO = ?,
    CLI_FOR = 'C', CODIGO_CLI_FOR = ?, VEND1 = 1, DATA_EMISSAO = CURDATE(), TRANSACAO = (SELECT transacao_venda FROM ${T('principal', 'empresa_parametros')} WHERE empresa_id = 1)`, [chave, p1.pedido, p1.cliente]);
  criados.notas.push(nf.insertId);
  await u.sql(`INSERT INTO ${T('principal', 'xml_fatur')} SET FATUR = ?, XML_NFE = '<nfeProc>ficticio</nfeProc>'`, [nf.insertId]);
  const v1 = varrer();
  conferir('a rotina acha a nota autorizada do pedido', v1.notas === 1 && v1.xmls === 0, v1);
  await enviarFila();
  const l1 = await naLoja(9001);
  conferir('nota informada na loja (número, série, chave e situação preparando)', l1.chavenfe === chave && l1.numnfe === '990901' && l1.serienfe === '1' && l1.situacao === 'preparando', l1);
  conferir('XML não é enviado com a opção desligada', !l1.xmlnfe);
  await u.api('PUT', `${BASE}/empresa/1`, { enviar_xml: 'S' });
  conferir('com a opção ligada a rotina acha o XML', varrer().xmls === 1);
  await enviarFila();
  conferir('XML enviado com a opção ligada', /ficticio/.test((await naLoja(9001)).xmlnfe || ''));
  const rs = await u.sql(`INSERT INTO ${T('principal', 'codigo_rastreamento')} SET COD_ORCAMENTO = ?, COD_NF = ?, COD_RASTREIO = 'FICT123BR', DATA_CADASTRO = NOW(), OBSERVACOES = ''`, [p1.pedido, nf.insertId]);
  criados.rastreios.push(rs.insertId);
  const rastrear = async () => { varrer(); await enviarFila(); return naLoja(9001); };
  let l2 = await rastrear();
  conferir('rastreio informado: pedido enviado', l2.situacao === 'enviado' && l2.codigorastreamento === 'FICT123BR', l2);
  await u.sql(`UPDATE ${T('principal', 'codigo_rastreamento')} SET DATA_ENTREGA = NOW() WHERE CODIGO = ?`, [rs.insertId]);
  l2 = await rastrear();
  conferir('com a data de entrega o pedido fica entregue', l2.situacao === 'entregue', l2);
  await u.api('PUT', `${BASE}/empresa/1`, { enviar_xml: 'N' });

  // 11. Vínculos e fila: recusas
  const usado = await recusado('PUT', `${BASE}/vinculos/produto/${lig.p}`, { empresas: [{ empresa_id: 1, integrar: 'S', ativo: 'S', codigos: [SKUS[0]] }] }, 422);
  conferir('SKU de outro produto é recusado (422)', usado, u.falhas.slice(-1)[0]);
  await u.api('PUT', `${BASE}/empresa/1`, { processado_por: 'DESKTOP' });
  conferir('processada pelo desktop: a web não importa (409)', await recusado('POST', `${BASE}/empresa/1/sincronizar`, {}, 409));
  conferir('processada pelo desktop: a web não envia a fila (409)', await recusado('POST', `${BASE}/empresa/1/fila/enviar`, {}, 409));
  await u.api('PUT', `${BASE}/empresa/1`, { processado_por: 'WEB' });

  // Limpeza do que o teste gravou direto no banco
  await u.sql(`DELETE FROM ${T('principal', 'codigo_rastreamento')} WHERE CODIGO IN (${criados.rastreios.join(',') || 0})`);
  await u.sql(`DELETE FROM ${T('principal', 'xml_fatur')} WHERE FATUR IN (${criados.notas.join(',') || 0})`);
  await u.sql(`DELETE FROM ${T('principal', 'cad_nf')} WHERE CODIGO IN (${criados.notas.join(',') || 0})`);
  await u.fechar();
  console.log(falhas ? `\n${falhas} falha(s)` : '\nTudo certo');
  process.exit(falhas ? 1 : 0);
}

main().catch(async (e) => { console.error(e); await u.fechar().catch(() => {}); process.exit(1); });
