// Teste de ponta a ponta da integração API Distribuidor no demo: API demo + distribuidor simulado (demo/distribuidor_simulado.js,
// porta 3077), nada sai da máquina.
// Pré-requisito: a API demo e o simulador no ar e o gerador já rodado (node demo/dados/distribuidor.js --limpar). O teste muda
// os dados: rode o gerador de novo depois.
// Rodar: DEMO_API=http://localhost:3030 node demo/testar_distribuidor.js
const u = require('./dados/util');
const { URL_API } = require('./dados/distribuidor');
const sim = require('./distribuidor_simulado');

const BASE = '/integracao/distribuidor';
const simular = async (rota, corpo) => (await fetch(`${URL_API}/_simulador/${rota}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) })).json();
const estado = async () => (await fetch(`${URL_API}/_simulador/estado`)).json();
let falhas = 0;
function conferir(nome, ok, detalhe = '') {
  console.log(`${ok ? 'ok  ' : 'FALHA'} ${nome}${ok ? '' : ` — ${typeof detalhe === 'string' ? detalhe : JSON.stringify(detalhe)}`}`);
  if (!ok) falhas += 1;
}
const recusado = async (metodo, rota, corpo, status) => {
  const r = await u.api(metodo, rota, corpo, { tolerar: true });
  return r === null && new RegExp(` -> ${status}`).test(u.falhas.slice(-1)[0] || '');
};

async function registro(T, numero) {
  const [r] = await u.sql(`SELECT p.ID id, p.SITUACAO s, p.PEDIDO_ID pedido, p.PENDENCIA pendencia, p.MENSAGEM mensagem, IFNULL(p.ASSINATURA <> p.ASSINATURA_LIDA, 0) alterado, o.SITUACAO sax,
      o.FILIAL filial, o.TOTAL_GERAL total, o.CLIENTE cliente, o.VENDEDOR vendedor, o.ID_PROJETO projeto, o.FORMA_PAGAMENTO forma, o.FRETE frete, TRIM(o.CIDADE_CLI) cidade, TRIM(o.OBSERVACOES) obs, o.SETOR setor,
      (SELECT COUNT(*) FROM ${T('principal', 'pro_orca')} x WHERE x.ORCAMENTO = o.CODIGO) itens, (SELECT COUNT(*) FROM ${T('principal', 'par_orca')} x WHERE x.ORCAMENTO = o.CODIGO) parcelas,
      (SELECT SUM(x.VALOR) FROM ${T('principal', 'par_orca')} x WHERE x.ORCAMENTO = o.CODIGO) soma, (SELECT SUM(x.QUANTIDADE) FROM ${T('principal', 'pro_orca')} x WHERE x.ORCAMENTO = o.CODIGO) qtd
    FROM ${T('principal', 'pedido_distribuidor')} p LEFT JOIN ${T('principal', 'cad_orca')} o ON o.CODIGO = p.PEDIDO_ID WHERE p.EMPRESA_ID = 1 AND p.NUMERO = ?`, [String(numero)]);
  return r || null;
}

async function main() {
  const T = u.T;
  await u.prepararApi();
  const sincronizar = () => u.api('POST', `${BASE}/empresa/1/sincronizar`, {});

  // 1. Configuração: o acesso não volta e não fica legível no banco
  const conf = await u.api('GET', `${BASE}/empresa/1`);
  const texto = JSON.stringify(conf);
  conferir('a tela nunca recebe a senha nem o identificador', conf.possui_senha && conf.possui_identificador && !texto.includes(sim.SENHA) && !texto.includes(sim.IDENTIFICADOR));
  const [linha] = await u.sql(`SELECT * FROM ${T('principal', 'integracao_distribuidor')} WHERE EMPRESA_ID = 1`);
  const cru = JSON.stringify(linha);
  conferir('acesso e token cifrados no banco e a automática do desktop desligada', linha.CREDENCIAIS_WEB && linha.TOKEN_WEB && !cru.includes(sim.SENHA) && !cru.includes(sim.IDENTIFICADOR) && !cru.includes('token-ficticio') && linha.INTEGRACAO_AUTOMATICA === 'N');
  conferir('ligar sem vendedor padrão é recusado (422)', await recusado('PUT', `${BASE}/empresa/1`, { vendedor_padrao_id: null }, 422));
  conferir('status de cancelado com letra é recusado (422)', await recusado('PUT', `${BASE}/empresa/1`, { status_cancelados: 'abc' }, 422));
  conferir('forma de pagamento repetida é recusada (422)', await recusado('PUT', `${BASE}/empresa/1/pagamentos`, { formas: [{ forma: 3, forma_pagamento_id: 1 }, { forma: 3, forma_pagamento_id: 2 }] }, 422));

  // 2. Pedidos do gerador
  const p1 = await registro(T, 5001);
  conferir('5001 entra como orçamento, com a comissão como produto e o total do distribuidor', p1 && p1.sax === 'EA' && p1.filial === 1 && p1.itens === 4 && Number(p1.total) === 1370.5, p1);
  conferir('5001 em 3 parcelas (mesmo código da forma) que fecham com o total', p1.forma === 4 && p1.parcelas === 3 && Number(p1.soma) === Number(p1.total), p1);
  conferir('5001 com o vendedor do e-mail, o projeto do integrador e a observação', p1.vendedor === 3 && Number(p1.projeto) > 0 && /manhã/.test(p1.obs), p1);
  const [prj] = await u.sql(`SELECT f.CNPJ c FROM ${T('publico', 'projeto')} p JOIN ${T('publico', 'cad_forn')} f ON f.CODIGO = p.FORNECEDOR_ID WHERE p.ID_PROJETO = ?`, [p1.projeto]);
  conferir('o integrador virou fornecedor com o CNPJ', prj && prj.c.replace(/\D/g, '') === sim.INTEGRADORES[1].cnpj_empresa, prj);
  const p2 = await registro(T, 5002);
  conferir('5002 lê o grupo que o desktop não conhecia, com frete FOB e a entrega em Londrina', p2.itens === 2 && p2.frete === 'F' && p2.cidade === 'Londrina', p2);
  conferir('5002 mudou no distribuidor: o SAX não foi regravado e a tela avisa', p2.alterado === 1 && Number(p2.qtd) === 14, p2);
  const p3 = await registro(T, 5003);
  conferir('5003 com o vendedor padrão; cancelado no distribuidor só gera aviso', p3.sax === 'EA' && p3.vendedor === 2 && /Cancelado no distribuidor/.test(p3.pendencia || ''), p3);
  const p4 = await registro(T, 5004);
  conferir('5004 com produto que falta espera na lista com o motivo', p4.s === 'E' && !p4.pedido && /999999/.test(p4.mensagem), p4);
  const p5 = await registro(T, 5005);
  conferir('5005 com forma sem ligação usa a padrão, com aviso', p5.forma === 1 && /Forma de pagamento 88/.test(p5.pendencia), p5);
  const p6 = await registro(T, 5006);
  conferir('5006 com total que não bate entra com aviso', p6.sax === 'EA' && /diferente do total do distribuidor/.test(p6.pendencia), p6);
  const p7 = await registro(T, 5007);
  conferir('5007 já cancelado não entra no SAX', !p7.pedido, p7);

  // 3. "Atualizar com os dados do distribuidor"
  const d2 = await u.api('GET', `${BASE}/pedidos/${p2.id}`);
  conferir('o detalhe diz que pode atualizar', JSON.stringify(d2).includes('"pode_atualizar":true'), d2);
  await u.api('POST', `${BASE}/pedidos/${p2.id}/atualizar`, {});
  const p2b = await registro(T, 5002);
  conferir('atualizado no mesmo orçamento, com a quantidade nova e as parcelas certas', p2b.pedido === p2.pedido && p2b.alterado === 0 && Number(p2b.qtd) === 17 && Number(p2b.total) === 443.3 && Number(p2b.soma) === 443.3 && p2b.setor === p2.setor, p2b);
  await simular('pedido/5001', { observacoes: 'Mudou depois de aprovado' });
  await u.sql(`UPDATE ${T('principal', 'cad_orca')} SET SITUACAO = 'AI' WHERE CODIGO = ?`, [p1.pedido]);
  await sincronizar();
  conferir('pedido aprovado no SAX não é atualizado (409)', (await registro(T, 5001)).alterado === 1 && await recusado('POST', `${BASE}/pedidos/${p1.id}/atualizar`, {}, 409));
  conferir('e continua como estava', /manhã/.test((await registro(T, 5001)).obs));

  // 4. Edição no SAX nunca é desfeita pela leitura
  await u.sql(`UPDATE ${T('principal', 'pro_orca')} SET QUANTIDADE = QUANTIDADE + 1 WHERE ORCAMENTO = ?`, [p5.pedido]);
  await sincronizar();
  conferir('o que foi editado no SAX continua depois de nova leitura', Number((await registro(T, 5005)).qtd) === Number(p5.qtd) + 1);

  // 5. Pedido que esperava produto: corrigido no distribuidor entra sozinho
  await simular('pedido/5004', { itens: { modulos: [{ id_item: 1, quantidade: 2, valor: 39.9 }] }, valor_total: 159.8 });
  await sincronizar();
  const p4b = await registro(T, 5004);
  conferir('5004 corrigido no distribuidor entra', p4b.s === 'I' && p4b.sax === 'EA' && !p4b.alterado && Number(p4b.total) === 159.8, p4b);

  // 6. Cliente já cadastrado: só campos vazios
  await u.sql(`UPDATE ${T('publico', 'cad_clie')} SET ENDERECO = 'Rua Antiga do Cadastro', EMAIL = '' WHERE CODIGO = ?`, [p6.cliente]);
  const doc = sim.montarPedido(5006).pedido_cliente.documento;
  const novo = await simular('pedido', { cliente: { documento: doc }, itens: { modulos: [{ id_item: 1, quantidade: 1, valor: 10 }] } });
  await sincronizar();
  const pn = await registro(T, novo.pedido.id);
  const [cli] = await u.sql(`SELECT TRIM(ENDERECO) e, TRIM(EMAIL) m FROM ${T('publico', 'cad_clie')} WHERE CODIGO = ?`, [p6.cliente]);
  conferir('cliente existente: endereço mantido e e-mail vazio preenchido', pn.cliente === p6.cliente && cli.e === 'Rua Antiga do Cadastro' && /exemplo/.test(cli.m), { pn, cli });

  // 7. Pedido já importado pelo desktop é adotado; ler de novo não duplica
  await u.sql(`UPDATE ${T('principal', 'cad_orca')} SET FILIAL = 0 WHERE CODIGO = ?`, [pn.pedido]);
  await u.sql(`DELETE FROM ${T('principal', 'pedido_distribuidor')} WHERE ID = ?`, [pn.id]);
  await sincronizar();
  const pd = await registro(T, novo.pedido.id);
  conferir('pedido já importado pelo desktop é adotado', pd.pedido === pn.pedido && pd.filial === 0, pd);
  const [dup] = await u.sql(`SELECT COUNT(*) q, COUNT(DISTINCT APIDISTRIBUIDOR_ID) d FROM ${T('principal', 'cad_orca')} WHERE APIDISTRIBUIDOR = 'S'`);
  conferir('nenhum pedido duplicado', Number(dup.q) === Number(dup.d), dup);

  // 8. Token vencido e falha passageira
  await simular('vencer');
  const antes = (await estado()).chamadas.filter((c) => c.rota === 'auth/getToken').length;
  await sincronizar();
  conferir('token vencido é renovado sozinho, uma vez', (await estado()).chamadas.filter((c) => c.rota === 'auth/getToken').length === antes + 1);
  await simular('config', { falhar500: 1 });
  conferir('falha passageira não perde a leitura', !!(await sincronizar()));

  // 9. Situação "Pedido": entra aprovado
  await u.api('PUT', `${BASE}/empresa/1`, { situacao_pedido: 'PEDIDO' });
  const ap = await simular('pedido', { itens: { modulos: [{ id_item: 1, quantidade: 3, valor: 39.9 }] } });
  await sincronizar();
  const pa = await registro(T, ap.pedido.id);
  conferir('com "Pedido aprovado" o pedido entra aprovado (AI)', pa.sax === 'AI', pa);
  await u.api('PUT', `${BASE}/empresa/1`, { situacao_pedido: 'ORCAMENTO' });

  // 10. Descartar
  const ruim = await simular('pedido', { itens: { modulos: [{ id_item: 888888, quantidade: 1, valor: 5 }] } });
  await sincronizar();
  const pr = await registro(T, ruim.pedido.id);
  conferir('descartar pedido que está no SAX é recusado (409)', await recusado('POST', `${BASE}/pedidos/descartar`, { ids: [pr.id, pa.id] }, 409) && (await registro(T, ruim.pedido.id)).s === 'E');
  await u.api('POST', `${BASE}/pedidos/descartar`, { ids: [pr.id] });
  await sincronizar();
  conferir('descartado não volta na próxima leitura', (await registro(T, ruim.pedido.id)).s === 'G');

  // 11. Produtos: estoque real e tabela de preços, no lugar do 10 fixo
  const enviados = (await estado()).produtos;
  const saldos = await u.sql(`SELECT PRODUTO p, SUM(ESTOQUE) q FROM ${T('principal', 'prod_setor')} WHERE PRODUTO IN (1, 2, 3) AND SETOR = ? GROUP BY PRODUTO`, [conf.setores_estoque[0].setor]);
  conferir('estoque enviado é o do setor escolhido (negativo vira 0), no lugar do 10 fixo', saldos.length === 3 && saldos.every((x) => enviados[x.p].quantidade_estoque === Math.max(0, Math.trunc(Number(x.q)))), { enviados, saldos });
  conferir('produto 1 enviado ativo e com preço', enviados['1'].ativo === 1 && enviados['1'].tabelas_preco[0].valor > 0, enviados['1']);
  conferir('produto 3 marcado como inativo sai da venda', enviados['3'] && enviados['3'].ativo === 0, enviados['3']);
  const fila = (await u.api('GET', `${BASE}/empresa/1/fila?limit=50`)).data;
  conferir('produto recusado fica na fila com o motivo', fila.some((l) => l.id_objeto === 4 && /recusado/.test(l.resultado)), fila);
  const r = await u.api('POST', `${BASE}/empresa/1/fila/reenviar`, { ids: fila.map((l) => l.id) });
  conferir('reenviar resolve a pendência', r && (await u.api('GET', `${BASE}/empresa/1/fila`)).total === 0, r);

  // 12. Preço e estoque alterados no SAX põem o produto na fila (só o que tem vínculo)
  const ganchos = JSON.parse(require('child_process').execFileSync(process.execPath, ['-e', `(async () => { const seq = require('./databases/sq_principal');
      await seq.transaction((transaction) => require('./services/precos/extensoes').aoGravarPreco({ produto: 1, tabelas: [${conf.tabela_preco_produto_id}], origem: 'RA', transaction }));
      await require('./services/estoque/integracoes').avisar(seq, '${u.PREFIXO}', [{ produto: 2, setor: ${conf.setores_estoque[0].setor}, ps: 0 }, { produto: 10, setor: ${conf.setores_estoque[0].setor}, ps: 0 }]);
      const [l] = await seq.query("SELECT ID_OBJETO p FROM ${u.PREFIXO}_principal.pendencias_integracao WHERE API = 'DISTRIBUIDOR' ORDER BY ID_OBJETO");
      console.log('R=' + JSON.stringify(l.map((x) => Number(x.p)))); process.exit(0); })().catch((e) => { console.error(e); process.exit(1); })`], {
    cwd: require('path').join(__dirname, '..'), encoding: 'utf8',
    env: { ...process.env, DB_HOST: process.env.DEMO_DB_HOST || '127.0.0.1', DB_PORT: process.env.DEMO_DB_PORT || '3307', DB_PREFIX: u.PREFIXO, MULTI_EMPRESA: 'N', DISTRIBUIDOR_LIBERADO: '' },
  }).split('R=')[1]);
  conferir('mudança de preço e de estoque põe na fila só os produtos com vínculo', JSON.stringify(ganchos) === '[1,2]', ganchos);
  await u.api('POST', `${BASE}/empresa/1/fila/enviar`, {});
  conferir('e a fila esvazia depois do envio', (await u.api('GET', `${BASE}/empresa/1/fila`)).total === 0);

  // 13. Processada pelo desktop: a web não faz nada
  await u.api('PUT', `${BASE}/empresa/1`, { processado_por: 'DESKTOP' });
  conferir('processada pelo desktop: a web não importa (409)', await recusado('POST', `${BASE}/empresa/1/sincronizar`, {}, 409));
  conferir('processada pelo desktop: a web não envia a fila (409)', await recusado('POST', `${BASE}/empresa/1/fila/enviar`, {}, 409));
  await u.api('PUT', `${BASE}/empresa/1`, { processado_por: 'WEB' });

  await u.fechar();
  console.log(falhas ? `\n${falhas} falha(s)` : '\nTudo certo');
  process.exit(falhas ? 1 : 0);
}

main().catch(async (e) => { console.error(e); await u.fechar().catch(() => {}); process.exit(1); });
