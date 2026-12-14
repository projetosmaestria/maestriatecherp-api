const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const estoqueUnidades = require('../../services/estoque/unidades');
const filiais = require('../../utils/filiais_usuario');
const saldosTerceiros = require('../../services/estoque/saldos_terceiros');

/*
 * Ações do menu "Mais ações" da listagem de clientes (as mesmas do menu de contexto da consulta de clientes do
 * SAX desktop, _Shared/forms_consulta/u_consultaClientes.pas). Cada ação tem a permissão do desktop e, como lá,
 * clientes de outros vendedores exigem "Consultar detalhes de clientes de outros vendedores" (001.22).
 *
 *   GET /cliente/:id/posicao             001.27  compras dos últimos 12 meses, pedidos e orçamentos em aberto, top produtos
 *   GET /cliente/:id/compras?tipo=       001.11 (produtos) / 001.16 (serviços) — itens das notas de venda
 *   GET /cliente/:id/saldos              001.17  movimentos de saldo/R.M.A. (mvto_saldos) e saldo por produto
 *   GET /cliente/:id/historicos          001.10  históricos do cliente gravados pelo desktop (cad_clie_auditoria)
 *   GET /cliente/:id/historico_vendedor  001.36  trocas de vendedor (historico_vendedor_cliente)
 *   PUT /cliente/:id/credito             364.01  crédito liberado (até o crédito disponível), como MostraCredito.pas
 *   GET|POST /cliente/:id/contatos_efetuados, DELETE /cliente/:id/contatos_efetuados/:contato
 *                                        482.01/.02/.04  "Efetuar contato" (Gestão de Vendas); cliente de outro vendedor:
 *                                        482.09 para ver e 482.10 para lançar/excluir, como u_consultaContatosEfetuadosCliente
 */

const P = () => bancoEmpresa.prefixo();
const PRINCIPAL = () => `${P()}_principal`;
const consultar = (sql, replacements) => publico.query(sql, { replacements, type: QueryTypes.SELECT });
const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(n(v) * 100) / 100;
const dataIso = (v) => {
	if (!v) return null;
	const t = v instanceof Date ? v.toISOString() : String(v);
	return t.slice(0, 10) > '1900-01-01' ? t.slice(0, 10) : null;
};
const dataValida = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');

const CAMINHO_001 = 'Aba Venda e Faturamento &gt; Cadastros &gt; Clientes &gt; 001 - Cadastro';
const PERMISSOES = {
	posicao: { codigo: '001.27', nome: 'Dashboard de Posição do Cliente', acao: 'ver a posição do cliente', caminho: CAMINHO_001 },
	produtos: { codigo: '001.11', nome: 'Produtos comprados por este cliente', acao: 'ver os produtos comprados pelo cliente', caminho: CAMINHO_001 },
	servicos: { codigo: '001.16', nome: 'Serviços comprados por este cliente', acao: 'ver os serviços comprados pelo cliente', caminho: CAMINHO_001 },
	saldos: { codigo: '001.17', nome: 'Movimentos de R.M.A./Saldo de produtos deste cliente', acao: 'ver os movimentos de saldo do cliente', caminho: CAMINHO_001 },
	historicos: { codigo: '001.10', nome: 'Consultar observações', acao: 'consultar os históricos do cliente', caminho: CAMINHO_001 },
	vendedor: { codigo: '001.36', nome: 'Histórico Vendedor', acao: 'ver o histórico de vendedores do cliente', caminho: CAMINHO_001 },
	credito: { codigo: '364.01', nome: 'Acessar', acao: 'liberar crédito de clientes', caminho: 'Aba Venda e Faturamento &gt; Cadastros &gt; Clientes &gt; 364 - Liberar crédito de clientes' },
	outros: { codigo: '001.22', nome: 'Consultar detalhes de clientes de outros vendedores', acao: 'consultar clientes de outros vendedores', caminho: CAMINHO_001 },
};

function semPermissao(res, p) {
	return res.status(403).json({
		message: `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; ${p.caminho} &gt; Marcar ${p.nome} (${p.codigo})</small>`,
	});
}

// Quem não é vendedor (ou é supervisor) tem acesso total às permissões de carteira, como na listagem de clientes
async function acessoTotal(req, codigo) {
	const vendedor = String(req.tipo || '').trim().toUpperCase() === 'V';
	return !vendedor || req.supervisor === 'S' || helper.verificarPermissao(codigo, req.userId);
}

/**
 * Confere a permissão da ação e o acesso ao cliente; devolve o cliente ({ codigo, nome, vendedor }) ou null
 * (a resposta de erro já foi enviada).
 */
async function clienteDaAcao(req, res, permissao) {
	if (req.supervisor !== 'S' && !(await helper.verificarPermissao(permissao.codigo, req.userId))) { semPermissao(res, permissao); return null; }
	const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
	const [c] = await consultar('SELECT CODIGO codigo, TRIM(NOME) nome, TRIM(APELIDO) apelido, VENDEDOR vendedor, CREDITO credito, CRED_LIBERADO credito_liberado FROM cad_clie WHERE CODIGO = :codigo', { codigo });
	if (!c) { res.status(404).json({ message: 'Cliente não encontrado.' }); return null; }
	if (String(c.vendedor || 0) !== String(req.userId) && !(await acessoTotal(req, PERMISSOES.outros.codigo))) { semPermissao(res, PERMISSOES.outros); return null; }
	return c;
}

const paginacao = (q, padrao = 50) => ({
	limit: Math.min(Math.max(parseInt(q.limit, 10) || padrao, 1), 500),
	offset: Math.max(parseInt(q.offset, 10) || 0, 0),
});

// Notas de venda válidas do cliente (mesma regra de ProdCliente.pas: transação de venda, nota e item não cancelados)
const NOTA_DE_VENDA = () => `nf.CLI_FOR = 'C' AND nf.CODIGO_CLI_FOR = :cliente AND COALESCE(nf.CANCELADA, 'N') <> 'S'
	AND EXISTS (SELECT 1 FROM ${PRINCIPAL()}.transacoes t WHERE t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL AND t.TIPO = 'V')`;

/**
 * GET /cliente/:id/posicao — compras por mês (12 meses), última compra, a receber e vencidos, pedidos e orçamentos em
 * aberto, produtos mais comprados e últimas notas. Movimento só das empresas (filiais) liberadas ao usuário
 * (utils/filiais_usuario.js; supervisor e acesso restrito veem todas); o financeiro segue também as regras do Contas a
 * receber (102.01 e demais) e volta `bloqueado` sem a permissão. O crédito é do cadastro (não é por empresa).
 */
module.exports.posicao = async function (req, res) {
	try {
		const c = await clienteDaAcao(req, res, PERMISSOES.posicao);
		if (!c) return;
		const pri = PRINCIPAL();
		const hoje = new Date();
		const inicioMeses = new Date(hoje.getFullYear(), hoje.getMonth() - 11, 1);
		const desde = `${inicioMeses.getFullYear()}-${String(inicioMeses.getMonth() + 1).padStart(2, '0')}-01`;
		const r = { cliente: c.codigo, desde, usuario: Number(req.userId) || 0 };
		const liberadas = await filiais.permitidas(req);
		const [fNf, fOrca, fCr] = await Promise.all([filiais.condicao(req, 'nf.FILIAL'), filiais.condicao(req, 'o.FILIAL'), filiais.condicao(req, 'cr.FILIAL')]);
		const receber = require('../financeiro/contas_receber');
		const acesso = await receber.acessoRecebimentos(req);
		const [mensal, abertos, produtos, notas, [totais], titulos] = await Promise.all([
			consultar(`SELECT DATE_FORMAT(nf.DATA_EMISSAO, '%Y-%m') mes, COUNT(*) notas, SUM(nf.TOTAL_NF) valor
				FROM ${pri}.cad_nf nf WHERE ${NOTA_DE_VENDA()}${fNf} AND nf.DATA_EMISSAO >= :desde GROUP BY 1 ORDER BY 1`, r),
			consultar(`SELECT CASE WHEN o.SITUACAO = 'EA' AND o.TIPO = 3 THEN 'os' WHEN o.SITUACAO = 'EA' THEN 'orcamentos' ELSE 'pedidos' END grupo,
				       COUNT(*) quantidade, SUM(o.TOTAL_GERAL) valor
				  FROM ${pri}.cad_orca o WHERE o.CLIENTE = :cliente AND o.SITUACAO IN ('EA', 'AI', 'AP', 'FP')${fOrca} GROUP BY 1`, r),
			// Soma na unidade base (mvto_produtos.QUANTIDADE), com a sigla dela
			consultar(`SELECT mp.PRODUTO produto, TRIM(p.DESCRICAO) descricao, SUM(mp.QUANTIDADE) quantidade, MAX(${estoqueUnidades.sql.siglaBase('mp.PRODUTO')}) unidade,
				       SUM(mp.TOTAL) valor, MAX(mp.DATA_MVTO) ultima
				  FROM ${pri}.mvto_produtos mp
				  JOIN ${pri}.cad_nf nf ON nf.CODIGO = mp.CHAVE_MVTO
				  LEFT JOIN cad_prod p ON p.CODIGO = mp.PRODUTO
				 WHERE mp.TIPO = 'F' AND COALESCE(mp.CANCELADA, 'N') = 'N' AND ${NOTA_DE_VENDA()}${fNf} AND mp.DATA_MVTO >= :desde
				 GROUP BY mp.PRODUTO ORDER BY valor DESC LIMIT 10`, r),
			consultar(`SELECT nf.CODIGO codigo, nf.NUMERO_NF numero, TRIM(s.NOME) serie, nf.DATA_EMISSAO data, nf.TOTAL_NF valor
				  FROM ${pri}.cad_nf nf LEFT JOIN ${pri}.series s ON s.CODIGO = nf.SERIE
				 WHERE ${NOTA_DE_VENDA()}${fNf} ORDER BY nf.DATA_EMISSAO DESC, nf.CODIGO DESC LIMIT 8`, r),
			consultar(`SELECT COUNT(*) notas, COALESCE(SUM(nf.TOTAL_NF), 0) valor FROM ${pri}.cad_nf nf WHERE ${NOTA_DE_VENDA()}${fNf} AND nf.DATA_EMISSAO >= :desde`, r),
			// A receber e vencidos com as regras do Contas a receber (mesma consulta da prévia) e as empresas liberadas
			acesso.permitido
				? consultar(`SELECT COALESCE(SUM(cr.VALOR), 0) a_receber, COUNT(*) titulos,
				       COALESCE(SUM(IF(cr.VENCIMENTO < CURDATE(), cr.VALOR, 0)), 0) vencido, COALESCE(SUM(cr.VENCIMENTO < CURDATE()), 0) titulos_vencidos,
				       MIN(IF(cr.VENCIMENTO < CURDATE(), cr.VENCIMENTO, NULL)) vencido_desde
				  FROM ${bancoEmpresa.banco('financeiro')}.ct_receb cr
				 WHERE cr.CLIENTE = :cliente AND (cr.DATA_PGTO IS NULL OR cr.DATA_PGTO <= '1900-01-01') AND IFNULL(cr.AGRUP_DESTINO, 0) = 0${receber.condicaoAcesso(acesso, 'cr')}${fCr}`, r)
				: Promise.resolve(null),
		]);
		const meses = [];
		for (let i = 0; i < 12; i++) {
			const d = new Date(inicioMeses.getFullYear(), inicioMeses.getMonth() + i, 1);
			const chave = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
			const m = mensal.find((x) => x.mes === chave);
			meses.push({ mes: chave, notas: m ? n(m.notas) : 0, valor: m ? r2(m.valor) : 0 });
		}
		const grupo = (g) => { const a = abertos.find((x) => x.grupo === g); return { quantidade: a ? n(a.quantidade) : 0, valor: a ? r2(a.valor) : 0 }; };
		const f = titulos && titulos[0];
		res.json({
			desde,
			// null = todas as empresas; senão, os códigos das liberadas (a tela avisa que os números são só delas)
			filiais: liberadas,
			compras_12_meses: { notas: n(totais.notas), valor: r2(totais.valor), ticket: n(totais.notas) ? r2(n(totais.valor) / n(totais.notas)) : 0 },
			ultima_compra: notas.length ? { data: dataIso(notas[0].data), valor: r2(notas[0].valor) } : null,
			financeiro: f ? {
				a_receber: r2(f.a_receber), titulos: n(f.titulos), vencido: r2(f.vencido), titulos_vencidos: n(f.titulos_vencidos),
				vencido_desde: dataIso(f.vencido_desde), credito: r2(c.credito), credito_liberado: r2(c.credito_liberado), so_os_seus: acesso.restritoAoProprio,
			} : { bloqueado: true },
			mensal: meses,
			em_aberto: { pedidos: grupo('pedidos'), orcamentos: grupo('orcamentos'), os: grupo('os') },
			produtos: produtos.map((p) => ({ produto: p.produto, descricao: p.descricao || `Produto ${p.produto}`, quantidade: n(p.quantidade), unidade: p.unidade || '', valor: r2(p.valor), ultima: dataIso(p.ultima) })),
			notas: notas.map((x) => ({ codigo: x.codigo, numero: x.numero, serie: x.serie || '', data: dataIso(x.data), valor: r2(x.valor) })),
		});
	} catch (erro) {
		console.error('Erro na posição do cliente:', erro);
		res.status(500).json({ message: 'Erro ao montar a posição do cliente.' });
	}
};

/**
 * GET /cliente/:id/compras?tipo=produtos|servicos&data_inicial=&data_final=&texto=&agrupar=1&offset=&limit=
 * Só as notas das empresas (filiais) liberadas ao usuário (utils/filiais_usuario.js); `filiais` na resposta (null = todas).
 */
module.exports.compras = async function (req, res) {
	try {
		const servicos = req.query.tipo === 'servicos';
		const c = await clienteDaAcao(req, res, servicos ? PERMISSOES.servicos : PERMISSOES.produtos);
		if (!c) return;
		const pri = PRINCIPAL();
		const { limit, offset } = paginacao(req.query);
		const r = { cliente: c.codigo, limit, offset };
		const filtros = [];
		if (dataValida(req.query.data_inicial)) { filtros.push('m.DATA_MVTO >= :inicial'); r.inicial = req.query.data_inicial; }
		if (dataValida(req.query.data_final)) { filtros.push('m.DATA_MVTO <= :final'); r.final = req.query.data_final; }
		const texto = String(req.query.texto || '').trim();
		const item = servicos ? 'SERVICO' : 'PRODUTO';
		const cadastro = servicos ? 'cad_serv i ON i.CODIGO = m.SERVICO' : 'cad_prod i ON i.CODIGO = m.PRODUTO';
		const descricao = servicos ? "COALESCE(NULLIF(TRIM(i.APLICACAO), ''), TRIM(m.COMPLEMENTO))" : 'TRIM(i.DESCRICAO)';
		if (texto) {
			r.texto = `%${texto}%`;
			filtros.push(`(${descricao} LIKE :texto${/^\d+$/.test(texto) ? ` OR m.${item} = :codigoTexto` : ''}${servicos ? '' : ' OR i.NUM_FABRICANTE LIKE :texto OR i.NUM_ORIGINAL LIKE :texto'})`);
			if (/^\d+$/.test(texto)) r.codigoTexto = Number(texto);
		}
		const base = `FROM ${pri}.${servicos ? 'mvto_servicos' : 'mvto_produtos'} m
			JOIN ${pri}.cad_nf nf ON nf.CODIGO = m.CHAVE_MVTO
			LEFT JOIN ${cadastro}
			WHERE ${servicos ? '' : "m.TIPO = 'F' AND "}COALESCE(m.CANCELADA, 'N') = 'N' AND ${NOTA_DE_VENDA()}${await filiais.condicao(req, 'nf.FILIAL')}${filtros.length ? ' AND ' + filtros.join(' AND ') : ''}`;
		const agrupar = req.query.agrupar === '1';
		let total;
		let linhas;
		if (agrupar) {
			[{ total }] = await consultar(`SELECT COUNT(DISTINCT m.${item}) total ${base}`, r);
			// Produtos: notas em unidades diferentes só somam na unidade base; unidade e último preço são os da unidade base
			linhas = await consultar(`SELECT m.${item} codigo, MAX(${descricao}) descricao, ${servicos ? "''" : `MAX(${estoqueUnidades.sql.siglaBase('m.PRODUTO')})`} unidade, COUNT(*) compras,
				SUM(m.QUANTIDADE) quantidade, SUM(m.TOTAL) valor, MAX(m.DATA_MVTO) ultima,
				SUBSTRING_INDEX(GROUP_CONCAT(m.VALOR_UNITARIO ORDER BY m.DATA_MVTO DESC), ',', 1) ultimo_preco
				${base} GROUP BY m.${item} ORDER BY ultima DESC, descricao LIMIT :limit OFFSET :offset`, r);
		} else {
			[{ total }] = await consultar(`SELECT COUNT(*) total ${base}`, r);
			// Produtos: quantidade, unidade e unitário na unidade do documento (e a quantidade na unidade base ao lado)
			linhas = await consultar(`SELECT m.${item} codigo, ${descricao} descricao,
				${servicos ? "'' unidade, m.QUANTIDADE quantidade, m.VALOR_UNITARIO unitario" : estoqueUnidades.sql.colunasItem('m')}, m.VALOR_DESCONTO desconto, m.TOTAL valor, m.DATA_MVTO data, nf.CODIGO nota_codigo, nf.NUMERO_NF nota,
				(SELECT TRIM(s.NOME) FROM ${pri}.series s WHERE s.CODIGO = nf.SERIE) serie
				${base} ORDER BY m.DATA_MVTO DESC, nf.CODIGO DESC LIMIT :limit OFFSET :offset`, r);
		}
		res.json({
			total: n(total), agrupado: agrupar, filiais: await filiais.permitidas(req),
			data: linhas.map((l) => ({
				...l, ...(l.quantidade_base !== undefined ? estoqueUnidades.camposItem(l) : {}), quantidade: n(l.quantidade), valor: r2(l.valor), unitario: l.unitario !== undefined ? n(l.unitario) : undefined,
				desconto: l.desconto !== undefined ? r2(l.desconto) : undefined, ultimo_preco: l.ultimo_preco !== undefined ? n(l.ultimo_preco) : undefined,
				compras: l.compras !== undefined ? n(l.compras) : undefined, data: dataIso(l.data), ultima: dataIso(l.ultima),
			})),
		});
	} catch (erro) {
		console.error('Erro nas compras do cliente:', erro);
		res.status(500).json({ message: 'Erro ao consultar as compras do cliente.' });
	}
};

/**
 * GET /cliente/:id/saldos — saldo por produto (entradas − saídas) e os movimentos de saldo/R.M.A., com período e
 * produto (o mesmo de GET /fornecedor/:id/saldos: services/estoque/saldos_terceiros.js).
 */
module.exports.saldos = async function (req, res) {
	try {
		const c = await clienteDaAcao(req, res, PERMISSOES.saldos);
		if (!c) return;
		res.json({ cliente: c.codigo, ...await saldosTerceiros.consultar(req, { cliFor: 'C', codigo: c.codigo, query: req.query }) });
	} catch (erro) {
		console.error('Erro nos saldos do cliente:', erro);
		res.status(500).json({ message: 'Erro ao consultar os movimentos de saldo do cliente.' });
	}
};

/** GET /cliente/:id/historicos — históricos do cliente gravados pelo desktop (cobrança, observações), mais recentes primeiro. */
module.exports.historicos = async function (req, res) {
	try {
		const c = await clienteDaAcao(req, res, PERMISSOES.historicos);
		if (!c) return;
		const { limit, offset } = paginacao(req.query);
		const r = { cliente: c.codigo, limit, offset };
		const [[{ total }], linhas] = await Promise.all([
			consultar('SELECT COUNT(*) total FROM cad_clie_auditoria WHERE LIG_ID_CLIENTE = :cliente', r),
			consultar(`SELECT a.ID_AUDITORIA id, a.DATA_REGISTRO data, TIME_FORMAT(a.HORA_REGISTRO, '%H:%i') hora, TRIM(CAST(a.MENSAGEM AS CHAR)) mensagem,
				COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) usuario, NULLIF(TRIM(a.STATUS), '') tipo, IF(a.REGISTRO = 'True', 'S', 'N') automatico
				  FROM cad_clie_auditoria a LEFT JOIN cad_vend v ON v.CODIGO = a.LIG_ID_USUARIO
				 WHERE a.LIG_ID_CLIENTE = :cliente ORDER BY a.DATA_REGISTRO DESC, a.HORA_REGISTRO DESC, a.ID_AUDITORIA DESC LIMIT :limit OFFSET :offset`, r),
		]);
		res.json({ total: n(total), data: linhas.map((l) => ({ ...l, data: dataIso(l.data) })) });
	} catch (erro) {
		console.error('Erro nos históricos do cliente:', erro);
		res.status(500).json({ message: 'Erro ao consultar os históricos do cliente.' });
	}
};

/** GET /cliente/:id/historico_vendedor — vendedores atribuídos ao cliente ao longo do tempo. */
module.exports.historicoVendedor = async function (req, res) {
	try {
		const c = await clienteDaAcao(req, res, PERMISSOES.vendedor);
		if (!c) return;
		const { limit, offset } = paginacao(req.query);
		const r = { cliente: c.codigo, limit, offset };
		const nome = (a) => `COALESCE(NULLIF(TRIM(${a}.APELIDO), ''), TRIM(${a}.NOME))`;
		const [[{ total }], linhas] = await Promise.all([
			consultar('SELECT COUNT(*) total FROM historico_vendedor_cliente WHERE CLIENTE_ID = :cliente', r),
			consultar(`SELECT h.ID id, DATE_FORMAT(h.DATA, '%Y-%m-%d %H:%i') data, h.VENDEDOR_ID vendedor_id, ${nome('v')} vendedor,
				${nome('u')} usuario, TRIM(h.OBSERVACAO) observacao
				  FROM historico_vendedor_cliente h
				  LEFT JOIN cad_vend v ON v.CODIGO = h.VENDEDOR_ID
				  LEFT JOIN cad_vend u ON u.CODIGO = h.USUARIO_ALTERACAO_ID
				 WHERE h.CLIENTE_ID = :cliente ORDER BY h.DATA DESC, h.ID DESC LIMIT :limit OFFSET :offset`, r),
		]);
		res.json({ total: n(total), vendedor_atual: c.vendedor, data: linhas });
	} catch (erro) {
		console.error('Erro no histórico de vendedores do cliente:', erro);
		res.status(500).json({ message: 'Erro ao consultar o histórico de vendedores do cliente.' });
	}
};

/** PUT /cliente/:id/credito { credito_liberado } — libera parte do crédito do cliente para uso nas vendas (até o disponível). */
module.exports.liberarCredito = async function (req, res) {
	try {
		const c = await clienteDaAcao(req, res, PERMISSOES.credito);
		if (!c) return;
		const valor = r2(String((req.body || {}).credito_liberado ?? '').replace(',', '.'));
		const disponivel = r2(c.credito);
		const problemas = [];
		if (!(valor >= 0)) problemas.push('Informe o valor a liberar (zero ou mais).');
		if (valor > disponivel) problemas.push(`Não é possível liberar mais crédito que o disponível (${disponivel.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}).`);
		if (problemas.length) return res.status(422).json({ message: problemas.join('<br>'), erros: problemas });
		await publico.query('UPDATE cad_clie SET CRED_LIBERADO = :valor WHERE CODIGO = :codigo', { replacements: { valor, codigo: c.codigo } });
		await auditoria.registrar(req, {
			tabela: 'cad_clie', entidade: 'Cliente', registroId: c.codigo, acao: 'A', descricao: c.apelido || c.nome,
			rotulos: { credito_liberado: 'Crédito liberado' }, antes: { credito_liberado: r2(c.credito_liberado) }, depois: { credito_liberado: valor },
		});
		res.json({ message: 'Crédito liberado.', credito: disponivel, credito_liberado: valor });
	} catch (erro) {
		console.error('Erro ao liberar crédito do cliente:', erro);
		res.status(500).json({ message: 'Erro ao liberar o crédito do cliente.' });
	}
};

/**
 * Registra a troca de vendedor feita pelo SAX Web no mesmo histórico que o desktop usa (historico_vendedor_cliente)
 * e grava a data de atribuição do vendedor no cliente (como uHistoricoVendedorCliente.pas do desktop).
 * `observacao` troca o texto padrão; `transaction` grava junto com a operação que chamou.
 */
module.exports.registrarTrocaVendedor = async function (req, cliente, anterior, novo, { observacao, transaction } = {}) {
	if (String(anterior || 0) === String(novo || 0)) return;
	await publico.query(`INSERT INTO historico_vendedor_cliente (CLIENTE_ID, VENDEDOR_ID, OBSERVACAO, DATA, USUARIO_ALTERACAO_ID)
		VALUES (:cliente, :novo, :obs, NOW(), :usuario)`, {
		replacements: {
			cliente, novo: Number(novo) || 0, usuario: Number(req.userId) || 0,
			obs: observacao || `VENDEDOR ${Number(anterior) || 0} ALTERADO PARA O VENDEDOR ${Number(novo) || 0} MANUALMENTE NO CADASTRO DO CLIENTE ${cliente} (MaestriaTech)`,
		},
		transaction,
	});
	const d = new Date();
	const p = (n) => String(n).padStart(2, '0');
	await publico.query('UPDATE cad_clie SET DATA_ATRIBUICAO_VENDEDOR = :data WHERE CODIGO = :cliente', {
		replacements: { cliente, data: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}` }, transaction,
	});
};

// ---------------------------------------------------------------- Efetuar contato (Gestão de Vendas > Contatos efetuados)

/*
 * "Efetuar contato..." do menu de contexto da consulta de clientes (ppGestaoContatosEfetuadosClick, 482.01), com as
 * regras de u_consultaContatosEfetuadosCliente.pas: 482.02 grava, 482.04 exclui; cliente de outro vendedor exige 482.09
 * para ver (cliente sem vendedor não exige) e 482.10 para lançar ou excluir. As regras de gravação são as mesmas do
 * Dashboard da Gestão de Vendas (services/vendas/gestao_vendas/dashboard_acoes.js), sem exigir o acesso ao dashboard.
 */
const gestaoVendas = () => require('../../services/vendas/gestao_vendas');
const CAMINHO_482 = 'Aba Venda e Faturamento &gt; 482 - GESTAO VENDAS: Contatos efetuados';
const PERMISSOES_CONTATO = {
	contatos: { codigo: '482.01', nome: 'Consultar', acao: 'consultar os contatos efetuados', caminho: CAMINHO_482 },
	contatos_novo: { codigo: '482.02', nome: 'Novo', acao: 'registrar contatos efetuados', caminho: CAMINHO_482 },
	contatos_excluir: { codigo: '482.04', nome: 'Excluir', acao: 'excluir contatos efetuados', caminho: CAMINHO_482 },
	contatos_outros_ver: { codigo: '482.09', nome: 'Visualizar Contatos do Cliente de Outros Vendedores', acao: 'ver os contatos efetuados dos clientes de outros vendedores', caminho: CAMINHO_482 },
	contatos_outros: { codigo: '482.10', nome: 'Alterar/Efetuar Contatos do Cliente de Outros Vendedores', acao: 'registrar ou excluir contatos dos clientes de outros vendedores', caminho: CAMINHO_482 },
};
const ROTULOS_CONTATO = { contato: 'Contato efetuado', ultimo_contato: 'Data do último contato' };

/** Permissões 482 do usuário e o cliente (com `outro` = de outro vendedor); null quando a resposta de erro já foi enviada. */
async function contextoContato(req, res) {
	const pares = await Promise.all(Object.entries(PERMISSOES_CONTATO).map(async ([k, p]) => [k, Boolean(await helper.verificarPermissao(p.codigo, req.userId))]));
	const pode = Object.fromEntries(pares);
	if (!pode.contatos) { semPermissao(res, PERMISSOES_CONTATO.contatos); return null; }
	const ctx = { usuario: { codigo: n(req.userId) }, pode: { ...pode, vendedores: true } };
	const codigo = n(helper.verificarDecodificarPk(req.params.id));
	const c = await gestaoVendas().dashboardAcoes.clienteVisivel(codigo, ctx, async () => true);
	return { ctx, c };
}

function erroContato(res, erro, contexto) {
	if (erro && erro.status && erro.status < 500) return res.status(erro.status).json({ message: erro.message, erros: [erro.message] });
	console.error(`Erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

const mensagemCanal = (d) => `${gestaoVendas().tabelas.CANAIS[d.canal] || d.canal}${d.efetivado ? ' (efetivado)' : ''}: ${String(d.mensagem).slice(0, 200)}`;
const logContato = (req, c, antes, depois) => auditoria.registrar(req, {
	tabela: 'cad_clie', entidade: 'Cliente', registroId: c.codigo, acao: 'A', antes, depois, rotulos: ROTULOS_CONTATO, descricao: c.apelido || c.nome,
});

/** GET /cliente/:id/contatos_efetuados — compradores, últimos contatos (50) e o que o usuário pode fazer. */
module.exports.contatosEfetuados = async function (req, res) {
	try {
		const x = await contextoContato(req, res);
		if (!x) return;
		const { ctx, c } = x;
		if (c.outro && c.vendedor && !ctx.pode.contatos_outros_ver) return semPermissao(res, PERMISSOES_CONTATO.contatos_outros_ver);
		res.json(await gestaoVendas().dashboardAcoes.contatos(c, ctx));
	} catch (erro) {
		erroContato(res, erro, 'carregar os contatos do cliente');
	}
};

/** POST /cliente/:id/contatos_efetuados { canal, mensagem, efetivado } — efetivado atualiza o último contato do cliente e da rede/grupo. */
module.exports.incluirContatoEfetuado = async function (req, res) {
	try {
		const x = await contextoContato(req, res);
		if (!x) return;
		const { ctx, c } = x;
		if (!ctx.pode.contatos_novo) return semPermissao(res, PERMISSOES_CONTATO.contatos_novo);
		if (c.outro && !ctx.pode.contatos_outros) return semPermissao(res, PERMISSOES_CONTATO.contatos_outros);
		const gv = gestaoVendas();
		const r = await gv.dashboardAcoes.incluirContato(c, req.body || {}, ctx);
		await logContato(req, c, { contato: '', ultimo_contato: c.ultimo_contato || '' }, { contato: mensagemCanal(r), ultimo_contato: r.efetivado ? r.data : c.ultimo_contato || '' });
		gv.dashboard.limparCache();
		res.status(201).json({ ...r, message: r.efetivado && r.atualizados.length > 1 ? `Contato registrado. Data do último contato atualizada em ${r.atualizados.length} clientes da rede/grupo.` : 'Contato registrado.' });
	} catch (erro) {
		erroContato(res, erro, 'gravar o contato efetuado');
	}
};

/** DELETE /cliente/:id/contatos_efetuados/:contato — exclui um contato manual do cliente (com log no desktop). */
module.exports.excluirContatoEfetuado = async function (req, res) {
	try {
		const x = await contextoContato(req, res);
		if (!x) return;
		const { ctx, c } = x;
		if (!ctx.pode.contatos_excluir) return semPermissao(res, PERMISSOES_CONTATO.contatos_excluir);
		if (c.outro && !ctx.pode.contatos_outros) return semPermissao(res, PERMISSOES_CONTATO.contatos_outros);
		const a = await gestaoVendas().dashboardAcoes.excluirContato(c, req.params.contato);
		await logContato(req, c, { contato: mensagemCanal({ ...a, efetivado: a.efetivado === 'S' }) }, { contato: 'Excluído' });
		await auditoria.logDesktop(req, '5', `CLIENTE ${c.codigo} Exclusão do contato efetuado. Contato do dia: ${a.data.split('-').reverse().join('/')} ${a.hora} / canal: ${a.canal} / ${String(a.mensagem).slice(0, 300)}`.slice(0, 1000));
		res.json({ excluido: a.id, message: 'Contato excluído.' });
	} catch (erro) {
		erroContato(res, erro, 'excluir o contato efetuado');
	}
};
