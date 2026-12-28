const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtrosVenda = require('./pedido_venda_filtros');
const bancoEmpresa = require('../../utils/banco_empresa');
const regrasVenda = require('./pedido_venda_parametros');
const formularioVenda = require('./pedido_venda_formulario');
const pedidoVersao = require('../../services/vendas/pedido_versao');
const statusPedido = require('../../services/vendas/status_pedido');
const estoque = require('../../services/estoque/movimento');

/*
 * Vendas > Orçamentos, Ordens de serviço e Pedidos (SAX Web). Uma tabela só no SAX desktop: cad_orca (cabeçalho),
 * pro_orca (produtos), ser_orca (serviços) e par_orca (parcelas), com ORCAMENTO = cad_orca.CODIGO.
 *
 * O tipo do cadastro (cad_orca.TIPO) separa orçamento (1 = gerado no sistema, 2 = gerado fora) de ordem de serviço (3);
 * a situação separa a fase: em aberto (EA, RE e CA sem data do pedido) fica em Orçamentos/OS; aprovado em diante
 * (AI, AP, FP, FI, BM e CA com data do pedido) é Pedido — com a origem orçamento ou OS, como no desktop
 * (permissões 017 - Contratos (em aberto)/Orçamentos/O.S. e 019 - Contratos (finalizados)/Pedidos).
 *
 * As ações gravam só as colunas que o desktop grava em cada uma e registram o motivo em obs_orc (TIPO 'VENDAS'),
 * a troca de status em log_status (banco xlog) e tudo na auditoria do SAX Web.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements, transaction) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements, transaction) => db_principal.query(sql, { replacements, transaction });

const CAMINHO_017 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Venda &gt; 017 - Contratos (em aberto)/Orçamentos/Ordens de serviço';
const CAMINHO_019 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Venda &gt; 019 - Contratos (finalizados)/Pedidos';

const PERMISSAO = {
	consultar_orcamentos: { codigo: '017.03', nome: 'Consultar Orçamentos', caminho: CAMINHO_017 },
	consultar_os: { codigo: '017.04', nome: 'Consultar Ordens de Serviços', caminho: CAMINHO_017 },
	novo: { codigo: '017.05', nome: 'Novo(a)', caminho: CAMINHO_017 },
	alterar: { codigo: '017.06', nome: 'Alterar', caminho: CAMINHO_017 },
	excluir: { codigo: '017.07', nome: 'Excluir', caminho: CAMINHO_017 },
	relatorios_orcamentos: { codigo: '017.08', nome: 'Relatórios', caminho: CAMINHO_017 },
	reprovar: { codigo: '017.10', nome: 'Reprovar', caminho: CAMINHO_017 },
	aprovar: { codigo: '017.11', nome: 'Finalizar', caminho: CAMINHO_017 },
	outros_orcamentos: { codigo: '017.13', nome: 'Ver Contratos/Orçamentos/O.S. de outros vendedores/técnicos', caminho: CAMINHO_017 },
	alterar_status: { codigo: '017.53', nome: 'Alterar status do orçamento', caminho: CAMINHO_017 },
	consultar_pedidos_orcamento: { codigo: '019.03', nome: 'Consultar Pedidos (orig. de Orçamentos)', caminho: CAMINHO_019 },
	consultar_pedidos_os: { codigo: '019.04', nome: 'Consultar Pedidos (orig. de Ordens de Serviços)', caminho: CAMINHO_019 },
	alterar_pedido: { codigo: '019.05', nome: 'Alterar', caminho: CAMINHO_019 },
	estornar: { codigo: '019.06', nome: 'Estornar', caminho: CAMINHO_019 },
	relatorios_pedidos: { codigo: '019.07', nome: 'Relatórios', caminho: CAMINHO_019 },
	outros_pedidos: { codigo: '019.09', nome: 'Ver Contratos/Pedidos de outros vendedores/técnicos', caminho: CAMINHO_019 },
	cancelar: { codigo: '019.25', nome: 'Cancelar Pedidos/Serviços/Contratos/Devoluções', caminho: CAMINHO_019 },
	// Contratos (TIPO 4): consulta separada por fase, como o desktop (017.01 em aberto / 019.01 finalizados)
	consultar_contratos: { codigo: '017.01', nome: 'Consultar Contratos (em aberto)', caminho: CAMINHO_017 },
	consultar_contratos_finalizados: { codigo: '019.01', nome: 'Consultar Contratos (finalizados)', caminho: CAMINHO_019 },
	aprovar_contrato: { codigo: '017.26', nome: 'Aprovar/Não aprovar', caminho: CAMINHO_017 },
	alterar_status_contrato: { codigo: '017.56', nome: 'Alterar status do contrato manualmente', caminho: CAMINHO_017 },
	estornar_separado: { codigo: '019.31', nome: 'Estornar Pedido Separado', caminho: CAMINHO_019 },
};

function semPermissao(res, acao, ...permissoes) {
	const p = permissoes[0];
	const marcar = permissoes.map((x) => `${x.nome} (${x.codigo})`).join(' ou ');
	return res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${p.caminho} &gt; Marcar ${marcar}</small>`,
	});
}

const pode = (permissao, req) => helper.verificarPermissao(permissao.codigo, req.userId);

const SITUACOES = {
	EA: 'Em aberto', RE: 'Reprovado', AI: 'Aprovado', AP: 'Aprovado parcial', FP: 'Faturado parcial', FI: 'Faturado',
	BM: 'Baixado', CA: 'Cancelado',
};
const TIPOS = { 1: 'Orçamento', 2: 'Orçamento (gerado fora do sistema)', 3: 'Ordem de serviço', 4: 'Contrato', 5: 'Devolução' };
const ehContrato = (r) => String(r && r.tipo) === '4';

const SQL_FASE_ABERTA = (a) => `(${a}.SITUACAO IN ('EA', 'RE') OR (${a}.SITUACAO = 'CA' AND ${a}.DATA_PEDIDO <= '1900-01-01'))`;
const SQL_FASE_PEDIDO = (a) => `(${a}.SITUACAO IN ('AI', 'AP', 'FP', 'FI', 'BM') OR (${a}.SITUACAO = 'CA' AND ${a}.DATA_PEDIDO > '1900-01-01'))`;

/** Telas do SAX Web: tipos de cadastro, fase, situações do filtro e permissões. */
const TELAS = {
	orcamentos: { tipos: ['1', '2'], fase: SQL_FASE_ABERTA, situacoes: ['EA', 'RE', 'CA'], padrao: ['EA'], outros: PERMISSAO.outros_orcamentos },
	os: { tipos: ['3'], fase: SQL_FASE_ABERTA, situacoes: ['EA', 'RE', 'CA'], padrao: ['EA'], outros: PERMISSAO.outros_orcamentos },
	pedidos: { tipos: ['1', '2', '3'], fase: SQL_FASE_PEDIDO, situacoes: ['AI', 'AP', 'FP', 'FI', 'BM', 'CA'], padrao: ['AI', 'AP', 'FP'], outros: PERMISSAO.outros_pedidos },
	// Vendas > Controle de pedidos: os mesmos pedidos (permissões, filiais e filtros), sem os cancelados, com a etapa de
	// entrega calculada pelas notas e pelo rastreamento (controllers/vendas/controle_pedidos.js)
	controle: { tipos: ['1', '2', '3'], fase: SQL_FASE_PEDIDO, situacoes: ['AI', 'AP', 'FP', 'FI', 'BM'], padrao: ['AI', 'AP', 'FP', 'FI'], outros: PERMISSAO.outros_pedidos },
	// Relatório de ordens de serviço: as duas fases (em aberto, 017.04, e as que já viraram pedido, 019.04), como o do desktop
	os_todas: { tipos: ['3'], fase: () => '1 = 1', situacoes: ['EA', 'RE', 'AI', 'AP', 'FP', 'FI', 'BM', 'CA'], padrao: ['EA', 'RE', 'AI', 'AP', 'FP', 'FI', 'BM', 'CA'], outros: null, catalogo: 'os' },
	// Contratos de venda (TIPO 4) nas duas fases: em aberto (017.01) e finalizados (019.01); o desktop só filtrava EA
	contratos: { tipos: ['4'], fase: () => '1 = 1', situacoes: ['EA', 'RE', 'AI', 'AP', 'FP', 'FI', 'BM', 'CA'], padrao: ['EA', 'AI', 'AP', 'FP'], outros: null },
};

const LOG = {
	tabela: 'cad_orca',
	rotulos: {
		situacao: 'Situação', status: 'Status', data_pedido: 'Data do pedido', data_aprovacao: 'Data da aprovação',
		data_cancelamento: 'Data do cancelamento', motivo: 'Motivo',
	},
};

const numero = (v) => Number(v) || 0;
const arred = (v, casas = 2) => Math.round(numero(v) * 10 ** casas) / 10 ** casas;
const pad2 = (n) => String(n).padStart(2, '0');
const dataValida = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && String(v) > '1900-01-01' ? String(v) : '');
const dataBr = (d) => (dataValida(d) ? d.split('-').reverse().join('/') : '');
const nomeColaborador = (a) => `COALESCE(NULLIF(TRIM(${a}.NOME), ''), ${a}.APELIDO)`;
const dataSql = (coluna, apelido) => `IF(${coluna} > '1900-01-01', DATE_FORMAT(${coluna}, '%Y-%m-%d'), NULL) AS ${apelido}`;

// As tabelas do desktop são latin1: troca a pontuação tipográfica comum e o que não couber vira "?"
const { paraLatin1 } = require('../../utils/latin1');

function agora() {
	const d = new Date();
	return {
		data: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`,
		hora: `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`,
	};
}

function diasEntre(inicio, fim) {
	return Math.round((Date.parse(`${fim}T00:00:00Z`) - Date.parse(`${inicio}T00:00:00Z`)) / 86400000);
}

/** Nome do registro conforme o tipo e a fase (para mensagens e auditoria). */
function entidade(r) {
	if (ehContrato(r)) return 'Contrato';
	if (['AI', 'AP', 'FP', 'FI', 'BM'].includes(r.situacao) || (r.situacao === 'CA' && r.data_pedido)) return 'Pedido de venda';
	return String(r.tipo) === '3' ? 'Ordem de serviço' : 'Orçamento de venda';
}

// Ordenação da listagem: campo -> expressão (desempate pelo número)
const ORDENACOES = {
	codigo: 'c.CODIGO', data_cadastro: 'c.DATA_CADASTRO', data_pedido: 'c.DATA_PEDIDO', previsao_entrega: 'c.PREVISAO_ENTREGA',
	cliente: 'cliente_nome', vendedor: 'vendedor_nome', total_geral: 'c.TOTAL_GERAL', situacao: 'c.SITUACAO', status: 'status_nome',
	empresa: 'c.FILIAL', data_validade: 'c.DATA_VALIDADE', inicio_vigencia: 'c.INICIO_VIGENCIA', fim_vigencia: 'c.FIM_VIGENCIA', data_cancelamento: 'c.DATA_CANCELAMENTO', id_interna: 'c.ID_INTERNA',
	total_produtos: 'c.TOTAL_PRODUTOS', total_servicos: 'c.TOTAL_SERVICOS', itens: 'itens', servicos: 'servicos',
};

/** ORDER BY pelo campo pedido: os fixos ou uma das colunas escolhidas na grid (catálogo da tela). */
function ordenacao(param, catalogo = {}, colunas = []) {
	try {
		const [o] = JSON.parse(param || '[]');
		const campo = o && (ORDENACOES[o.campo] || colunasGrid.ordemDa(catalogo, colunas, o.campo));
		const dir = String(o && o.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (campo) return `${campo} ${dir}, c.CODIGO ${dir}`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return 'c.CODIGO DESC';
}

/**
 * Filtros de tela e de visibilidade. Devolve { erro } (403/422) ou { onde, valores }.
 * Sem "Ver ... de outros vendedores/técnicos", só os registros em que o usuário é o vendedor ou um dos técnicos.
 */
async function filtrosDaTela(req, tela) {
	const t = TELAS[tela];
	if (!t) return { erro: { status: 422, message: 'Informe a tela: orcamentos, os, pedidos, controle ou contratos.' } };
	const filtros = [`c.TIPO IN (:tipos)`, t.fase('c')];
	const valores = { tipos: t.tipos };

	if (tela === 'orcamentos' && !(await pode(PERMISSAO.consultar_orcamentos, req))) {
		return { erro: { negado: ['consultar orçamentos de venda', PERMISSAO.consultar_orcamentos] } };
	}
	if (tela === 'os' && !(await pode(PERMISSAO.consultar_os, req))) {
		return { erro: { negado: ['consultar ordens de serviço', PERMISSAO.consultar_os] } };
	}
	if (tela === 'pedidos' || tela === 'controle') {
		const deOrcamento = await pode(PERMISSAO.consultar_pedidos_orcamento, req);
		const deOs = await pode(PERMISSAO.consultar_pedidos_os, req);
		if (!deOrcamento && !deOs) {
			return { erro: { negado: ['consultar pedidos de venda', PERMISSAO.consultar_pedidos_orcamento, PERMISSAO.consultar_pedidos_os] } };
		}
		// Origem: o filtro da tela e o que o usuário pode ver
		let tipos = [...t.tipos];
		if (!deOrcamento) tipos = ['3'];
		if (!deOs) tipos = ['1', '2'];
		if (req.query.origem === 'orcamento') tipos = tipos.filter((x) => x !== '3');
		if (req.query.origem === 'os') tipos = tipos.filter((x) => x === '3');
		valores.tipos = tipos.length ? tipos : ['0'];
	}

	if (tela === 'os_todas') {
		const abertas = await pode(PERMISSAO.consultar_os, req);
		const finalizadas = await pode(PERMISSAO.consultar_pedidos_os, req);
		if (!abertas && !finalizadas) {
			return { erro: { negado: ['consultar ordens de serviço', PERMISSAO.consultar_os, PERMISSAO.consultar_pedidos_os] } };
		}
		valores.usuario = Number(req.userId) || 0;
		const fase = (sql, outros) => `(${sql}${outros ? '' : ' AND (c.VENDEDOR = :usuario OR c.TECNICO_EXECUCAO_OS_ID = :usuario OR c.TECNICO_ORCAMENTO_OS_ID = :usuario)'})`;
		const partes = [];
		if (abertas) partes.push(fase(SQL_FASE_ABERTA('c'), await pode(PERMISSAO.outros_orcamentos, req)));
		if (finalizadas) partes.push(fase(SQL_FASE_PEDIDO('c'), await pode(PERMISSAO.outros_pedidos, req)));
		filtros.push(`(${partes.join(' OR ')})`);
	} else if (tela === 'contratos') {
		// Em aberto (EA, RE e CA sem data do pedido) com 017.01; finalizados (convertidos em pedido) com 019.01. Sem "ver de
		// outros vendedores" da fase (017.13 / 019.09), só os contratos em que o usuário é o vendedor
		const abertos = await pode(PERMISSAO.consultar_contratos, req);
		const finalizados = await pode(PERMISSAO.consultar_contratos_finalizados, req);
		if (!abertos && !finalizados) {
			return { erro: { negado: ['consultar contratos de venda', PERMISSAO.consultar_contratos, PERMISSAO.consultar_contratos_finalizados] } };
		}
		valores.usuario = Number(req.userId) || 0;
		const fase = (sql, outros) => `(${sql}${outros ? '' : ' AND c.VENDEDOR = :usuario'})`;
		const partes = [];
		if (abertos) partes.push(fase(SQL_FASE_ABERTA('c'), await pode(PERMISSAO.outros_orcamentos, req)));
		if (finalizados) partes.push(fase(SQL_FASE_PEDIDO('c'), await pode(PERMISSAO.outros_pedidos, req)));
		filtros.push(`(${partes.join(' OR ')})`);
	} else if (!(await pode(t.outros, req))) {
		filtros.push('(c.VENDEDOR = :usuario OR c.TECNICO_EXECUCAO_OS_ID = :usuario OR c.TECNICO_ORCAMENTO_OS_ID = :usuario)');
		valores.usuario = Number(req.userId) || 0;
	}
	// Empresas liberadas ao usuário e setores (PERMISSAO_FILIAL_SETOR), como a consulta do desktop
	const visivel = await regrasVenda.visibilidade(req, 'c');
	if (visivel) filtros.push(visivel.replace(/^ AND /, ''));
	return { filtros, valores };
}

/**
 * GET /pedidos_venda?tela=orcamentos|os|pedidos&situacao=&filial=&vendedor=&cliente=&status=&origem=&data_tipo=&data_inicio=&data_fim=&texto=&ordem=&offset=&limit=
 *     &avancado=<JSON do filtro avançado>&somente_total=1&colunas=a,b,c (colunas escolhidas na grid)
 */
/**
 * Filtros da listagem (tela, situação, empresa, vendedor, cliente, status, datas, texto e filtro avançado) com a
 * visibilidade do usuário. Usada pela listagem, pela exportação dos itens e pelo relatório. Responde 403/422 e devolve
 * null quando não dá; senão { tela, t, filtros, valores, onde, juncoes, catalogoColunas, colunas }.
 */
async function consultaDaTela(req, res, tela = String(req.query.tela || '')) {
	const base = await filtrosDaTela(req, tela);
	if (base.erro) {
		if (base.erro.negado) semPermissao(res, ...base.erro.negado);
		else res.status(base.erro.status).json({ message: base.erro.message });
		return null;
	}
	const { filtros, valores } = base;
	const t = TELAS[tela];

	if (String(req.query.situacao || '').toLowerCase() !== 'todas') {
		const pedidas = String(req.query.situacao || '').toUpperCase().split(',').map((s) => s.trim()).filter((s) => t.situacoes.includes(s));
		filtros.push('c.SITUACAO IN (:situacoes)');
		valores.situacoes = pedidas.length ? pedidas : t.padrao;
	}
	for (const [param, coluna] of [['filial', 'c.FILIAL'], ['vendedor', 'c.VENDEDOR'], ['cliente', 'c.CLIENTE']]) {
		const v = parseInt(helper.verificarDecodificarPk(req.query[param]), 10);
		// Relatório de OS: o campo é "Vendedor / técnico" (vendedor, técnicos da OS e os vinculados a ela, como no desktop)
		const sql = tela === 'os_todas' && param === 'vendedor'
			? `(c.VENDEDOR = :vendedor OR c.TECNICO_EXECUCAO_OS_ID = :vendedor OR c.TECNICO_ORCAMENTO_OS_ID = :vendedor OR EXISTS (SELECT 1 FROM ${P()}_principal.vend_orca vo WHERE vo.ORCAMENTO = c.CODIGO AND vo.VENDEDOR = :vendedor))`
			: `${coluna} = :${param}`;
		if (v > 0) { filtros.push(sql); valores[param] = v; }
	}
	// Projeto do pedido ou do serviço (como o campo "Projeto" do filtro avançado)
	const projeto = parseInt(req.query.projeto, 10);
	if (projeto > 0) { filtros.push('(c.ID_PROJETO = :projeto OR c.PROJETO_SERVICO_ID = :projeto)'); valores.projeto = projeto; }
	// Controle de pedidos: etapa de entrega (pedido, faturado, em trânsito, entregue) e só os pedidos de e-commerce
	if (tela === 'controle') {
		filtros.push("c.SITUACAO <> 'CA'");
		const etapaPedido = require('../../services/vendas/etapa_pedido');
		const etapas = String(req.query.etapa || '').split(',').map((x) => x.trim()).filter((x) => etapaPedido.ETAPAS[x]);
		if (etapas.length) { filtros.push(`${etapaPedido.etapaSql()} IN (:etapas)`); valores.etapas = etapas; }
		if (req.query.ecommerce === 'S') filtros.push(etapaPedido.ECOMMERCE_SQL);
	}
	const status = String(req.query.status || '').split(',').map((s) => parseInt(s, 10)).filter((s) => s > 0);
	if (status.length) { filtros.push('c.STATUS IN (:status)'); valores.status = status; }
	// Registros escolhidos (selecionados na grid ou o da prévia): só dentro dos filtros e da visibilidade acima
	const codigos = String(req.query.codigos || '').split(',').map((x) => parseInt(helper.verificarDecodificarPk(x.trim()), 10)).filter((x) => x > 0);
	if (codigos.length) { filtros.push('c.CODIGO IN (:codigosEscolhidos)'); valores.codigosEscolhidos = codigos.slice(0, 5000); }

	const colunaData = { pedido: 'c.DATA_PEDIDO', entrega: 'c.PREVISAO_ENTREGA', inicio_vigencia: 'c.INICIO_VIGENCIA', fim_vigencia: 'c.FIM_VIGENCIA' }[req.query.data_tipo] || 'c.DATA_CADASTRO';
	// Contratos: vencendo no prazo de aviso (PRAZO_AVISO_VENCIMENTO_CONTRATO) ou já vencidos (regra do aviso do desktop)
	if (tela === 'contratos' && ['vencendo', 'vencidos', 'vigentes'].includes(req.query.vencimento)) {
		filtros.push(require('../../services/vendas/contrato_vigencia').condicao(req.query.vencimento, 'c'));
	}
	if (dataValida(req.query.data_inicio)) { filtros.push(`${colunaData} >= :dataInicio`); valores.dataInicio = req.query.data_inicio; }
	if (dataValida(req.query.data_fim)) { filtros.push(`${colunaData} <= :dataFim`); valores.dataFim = req.query.data_fim; }

	const texto = String(req.query.texto || '').trim();
	if (texto) {
		valores.texto = `%${texto}%`;
		const porCodigo = /^\d+$/.test(texto) ? ' OR c.CODIGO = :codigoTexto' : '';
		if (porCodigo) valores.codigoTexto = Number(texto);
		const digitos = texto.replace(/\D/g, '');
		const porDocumento = digitos.length >= 3 ? ` OR REPLACE(REPLACE(REPLACE(cl.CPF, '.', ''), '-', ''), '/', '') LIKE :documento` : '';
		if (porDocumento) valores.documento = `%${digitos}%`;
		filtros.push(`(cl.NOME LIKE :texto OR cl.APELIDO LIKE :texto OR v.NOME LIKE :texto OR v.APELIDO LIKE :texto
		               OR c.ID_INTERNA LIKE :texto OR c.COD_EXTERNO LIKE :texto${porCodigo}${porDocumento})`);
	}

	// Filtro avançado: condições com os campos do catálogo da tela (pedido_venda_filtros.js)
	if (req.query.avancado) {
		try {
			const avancado = compilar(req.query.avancado, filtrosVenda.campos(t.catalogo || tela), { permitido: await filtrosVenda.permitido(req) });
			if (avancado.sql) { filtros.push(avancado.sql); Object.assign(valores, avancado.repl); }
		} catch (erro) {
			if (erro instanceof ErroFiltro) { res.status(422).json({ message: erro.message, erros: [erro.message] }); return null; }
			throw erro;
		}
	}
	const catalogoColunas = filtrosVenda.colunas(t.catalogo || tela);
	const colunas = req.query.colunas ? colunasGrid.colunasValidas(catalogoColunas, req.query.colunas) : [];

	const onde = filtros.join(' AND ');
	const juncoes = `
		  LEFT JOIN ${P()}_publico.cad_clie cl ON cl.CODIGO = c.CLIENTE
		  LEFT JOIN ${P()}_publico.cad_vend v ON v.CODIGO = c.VENDEDOR`;
	return { tela, t, filtros, valores, onde, juncoes, catalogoColunas, colunas };
}

module.exports.index = async function (req, res) {
	try {
		const consulta = await consultaDaTela(req, res);
		if (!consulta) return;
		const { tela, valores, onde, juncoes, catalogoColunas, colunas } = consulta;

		const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
		const todos = String(req.query.limit) === '-1';
		const limit = todos ? 50000 : Math.min(Math.max(parseInt(req.query.limit, 10) || 25, 1), 100);
		// Contratos: vigência, responsável e cliente financeiro, adendos, renovação, títulos e assinatura eletrônica
		const extrasContrato = tela === 'contratos' ? await require('../../services/vendas/contrato_vigencia').selectListagem('c') : '';

		const [{ total, valor_total }] = await consultar(
			`SELECT COUNT(*) AS total, COALESCE(SUM(c.TOTAL_GERAL), 0) AS valor_total FROM ${P()}_principal.cad_orca c ${juncoes} WHERE ${onde}`, valores);
		if (req.query.somente_total === '1') return res.json({ total: Number(total), valor_total: numero(valor_total) });
		const linhas = await consultar(`
			SELECT c.CODIGO AS codigo, c.TIPO AS tipo, c.FILIAL AS filial, COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ) AS empresa,
			       c.SITUACAO AS situacao, DATE_FORMAT(c.DATA_CADASTRO, '%Y-%m-%d') AS data_cadastro,
			       ${dataSql('c.DATA_PEDIDO', 'data_pedido')}, ${dataSql('c.PREVISAO_ENTREGA', 'previsao_entrega')},
			       ${dataSql('c.DATA_VALIDADE', 'data_validade')}, ${dataSql('c.DATA_CANCELAMENTO', 'data_cancelamento')},
			       c.TOTAL_PRODUTOS AS total_produtos, c.TOTAL_SERVICOS AS total_servicos, c.TOTAL_GERAL AS total_geral,
			       c.CLIENTE AS cliente_codigo, TRIM(cl.NOME) AS cliente_nome, TRIM(cl.APELIDO) AS cliente_apelido, TRIM(cl.CPF) AS cliente_documento,
			       TRIM(cl.CIDADE) AS cliente_cidade, TRIM(cl.ESTADO) AS cliente_uf, TRIM(cl.CELULAR) AS cliente_celular, TRIM(cl.TELEFONE_COM) AS cliente_telefone,
			       c.VENDEDOR AS vendedor_codigo, ${nomeColaborador('v')} AS vendedor_nome,
			       c.STATUS AS status_codigo, st.DESCRICAO AS status_nome, st.COR AS status_cor,
			       NULLIF(TRIM(c.ID_INTERNA), '') AS id_interna, tp.TIPO AS tipo_pedido_nome, tos.DESCRICAO AS tipo_os_nome,
			       IF(c.DESTACAR = 'S', 'S', 'N') AS destacar, IF(c.PRONTA_ENTREGA = 'S', 'S', 'N') AS pronta_entrega,
			       ${dataSql('c.DATA_APROV', 'data_aprovacao')},
			       IF(${filtrosVenda.aguardandoAprovacaoSql()}, 'S', 'N') AS aguardando_aprovacao,
			       (SELECT COUNT(*) FROM ${P()}_principal.pro_orca p WHERE p.ORCAMENTO = c.CODIGO) AS itens,
			       (SELECT COUNT(*) FROM ${P()}_principal.ser_orca s WHERE s.ORCAMENTO = c.CODIGO) AS servicos
			       ${extrasContrato}
			       ${colunasGrid.selectExtra(catalogoColunas, colunas)}
			  FROM ${P()}_principal.cad_orca c ${juncoes}
			  LEFT JOIN ${P()}_principal.empresas e ON e.FILIAL = c.FILIAL
			  LEFT JOIN ${P()}_publico.cad_status st ON st.CODIGO = c.STATUS AND c.STATUS > 0
			  LEFT JOIN ${P()}_publico.tipos_pedidos tp ON tp.CODIGO = c.TIPO_PEDIDO AND c.TIPO_PEDIDO > 0
			  LEFT JOIN ${P()}_publico.tipos_os tos ON tos.CODIGO = c.TIPO_OS AND c.TIPO_OS > 0
			 WHERE ${onde}
			 ORDER BY ${ordenacao(req.query.ordem, catalogoColunas, colunas)}
			 LIMIT :limit OFFSET :offset`, { ...valores, limit, offset });

		const hoje = agora().data;
		res.json({
			total: Number(total),
			valor_total: numero(valor_total),
			data: (tela === 'contratos' ? await require('./contrato_venda').marcarSomenteConsulta(linhas) : linhas).map((l) => ({
				...l,
				tipo_nome: TIPOS[l.tipo] || l.tipo,
				situacao_nome: SITUACOES[l.situacao] || l.situacao,
				total_produtos: numero(l.total_produtos), total_servicos: numero(l.total_servicos), total_geral: numero(l.total_geral),
				itens: Number(l.itens), servicos: Number(l.servicos),
				dias_em_aberto: l.situacao === 'EA' && l.data_cadastro > '1900-01-01' && tela !== 'contratos' ? diasEntre(l.data_cadastro, hoje) : null,
				// "Aprovado pelo cliente" (017.26): orçamento/OS em aberto com a data da aprovação marcada
				aprovado_cliente: l.situacao === 'EA' && !!l.data_aprovacao && tela !== 'contratos' ? 'S' : 'N',
				...(tela === 'contratos' ? require('../../services/vendas/contrato_vigencia').linha(l, hoje) : {}),
			})),
			permissoes: await permissoesDoUsuario(req),
		});
	} catch (erro) {
		console.error('Erro ao listar pedidos de venda:', erro);
		res.status(500).json({ message: 'Erro ao listar os registros de venda.' });
	}
};

async function permissoesDoUsuario(req) {
	const r = {};
	for (const chave of ['aprovar', 'reprovar', 'estornar', 'cancelar', 'alterar_status', 'excluir', 'estornar_separado']) r[chave] = await pode(PERMISSAO[chave], req);
	return r;
}

/** Cabeçalho para as ações (com bloqueio da linha na transação). */
async function registroParaAcao(codigo, transaction) {
	const [r] = await consultar(`
		SELECT c.CODIGO AS codigo, c.TIPO AS tipo, c.SITUACAO AS situacao, c.STATUS AS status, c.VENDEDOR AS vendedor,
		       c.FILIAL AS filial, c.SETOR AS setor, c.CLIENTE AS cliente, c.DESTACAR AS destacar, c.PRONTA_ENTREGA AS pronta_entrega,
		       c.TECNICO_EXECUCAO_OS_ID AS tecnico_execucao, c.TECNICO_ORCAMENTO_OS_ID AS tecnico_orcamento, c.SIT_SEPAR AS separacao,
		       ${dataSql('c.DATA_PEDIDO', 'data_pedido')}, ${dataSql('c.DATA_APROV', 'data_aprovacao')}, ${dataSql('c.DATA_CANCELAMENTO', 'data_cancelamento')},
		       (SELECT COALESCE(SUM(p.QTDE_FATURADA), 0) FROM ${P()}_principal.pro_orca p WHERE p.ORCAMENTO = c.CODIGO)
		     + (SELECT COALESCE(SUM(s.QTDE_FATURADA), 0) FROM ${P()}_principal.ser_orca s WHERE s.ORCAMENTO = c.CODIGO)
		     + (SELECT COUNT(*) FROM ${P()}_principal.par_orca x WHERE x.ORCAMENTO = c.CODIGO AND x.FATURADO = 'S') AS faturado,
		       (SELECT COALESCE(SUM(p.QTDE_SEPARADA), 0) FROM ${P()}_principal.pro_orca p WHERE p.ORCAMENTO = c.CODIGO) AS separado,
		       (SELECT COUNT(*) FROM ${P()}_principal.pro_orca p WHERE p.ORCAMENTO = c.CODIGO)
		     + (SELECT COUNT(*) FROM ${P()}_principal.ser_orca s WHERE s.ORCAMENTO = c.CODIGO) AS linhas,
		       c.CODIGO_ORCAMENTO_PAI AS contrato_pai
		  FROM ${P()}_principal.cad_orca c
		 WHERE c.CODIGO = :codigo
		 ${transaction ? 'FOR UPDATE' : ''}`, { codigo }, transaction);
	return r || null;
}

/**
 * Sem "ver de outros", o usuário só age nos registros em que é o vendedor ou técnico; e só nos das empresas/setores
 * liberados (PERMISSAO_FILIAL_SETOR). Fora disso o registro responde 404.
 */
async function podeVer(req, r) {
	if (!(await regrasVenda.visivel(req, r))) return false;
	const usuario = Number(req.userId) || 0;
	if ([r.vendedor, r.tecnico_execucao, r.tecnico_orcamento].map(Number).includes(usuario)) return true;
	const pedido = ehContrato(r) ? contratoFinalizado(r) : entidade(r) === 'Pedido de venda';
	return pode(pedido ? PERMISSAO.outros_pedidos : PERMISSAO.outros_orcamentos, req);
}

/** Contrato já convertido em pedido (Finalizar): AI, AP, FP, FI, BM ou cancelado depois disso. */
function contratoFinalizado(r) {
	return ['AI', 'AP', 'FP', 'FI', 'BM'].includes(r.situacao) || (r.situacao === 'CA' && !!r.data_pedido);
}

/** Permissão de consulta do registro conforme o tipo e a fase (a mesma da tela em que ele aparece). */
function permissaoConsulta(r) {
	if (ehContrato(r)) return contratoFinalizado(r) ? PERMISSAO.consultar_contratos_finalizados : PERMISSAO.consultar_contratos;
	const pedido = entidade(r) === 'Pedido de venda';
	if (pedido) return String(r.tipo) === '3' ? PERMISSAO.consultar_pedidos_os : PERMISSAO.consultar_pedidos_orcamento;
	return String(r.tipo) === '3' ? PERMISSAO.consultar_os : PERMISSAO.consultar_orcamentos;
}

async function apelidoUsuario(usuario) {
	const [u] = await consultar(`SELECT TRIM(APELIDO) AS apelido, ${nomeColaborador('v')} AS nome FROM ${P()}_publico.cad_vend v WHERE v.CODIGO = :usuario`, { usuario });
	return u || { apelido: '', nome: '' };
}

async function gravarObservacao(codigo, usuario, texto, quando, transaction) {
	await executar(`
		INSERT INTO ${P()}_principal.obs_orc (ORCAMENTO, USUARIO, DATA_CADASTRO, HORA_CADASTRO, OBSERVACAO, TIPO)
		VALUES (:codigo, :usuario, :data, :hora, :texto, 'VENDAS')`,
	{ codigo, usuario, data: quando.data, hora: quando.hora, texto: paraLatin1(texto).slice(0, 600) }, transaction);
}

/**
 * Ações de situação. Cada uma: de quais situações parte, para qual vai, a permissão, se exige motivo e o
 * texto gravado em obs_orc (mesmo formato do desktop: "Motivo do estorno : ...").
 * "Finalizar (converter em pedido)" (POST /:id/aprovar) não está aqui: usa a rotina do "Salvar e finalizar"
 * (pedido_venda_gravacao.js finalizar), com as mesmas conferências (transação, parcelas, desconto do vendedor...).
 */
const ACOES = {
	reprovar: { de: ['EA'], para: 'RE', permissao: PERMISSAO.reprovar, verbo: 'reprovar', feito: 'reprovado', motivo: 'Motivo da reprovação' },
	estornar: { de: ['AI', 'AP'], para: 'EA', permissao: PERMISSAO.estornar, verbo: 'estornar', feito: 'estornado', motivo: 'Motivo do estorno' },
	cancelar: { de: ['AI', 'AP'], para: 'CA', permissao: PERMISSAO.cancelar, verbo: 'cancelar', feito: 'cancelado', motivo: 'Motivo do cancelamento' },
};

async function mudarSituacao(req, res, nome) {
	const acao = ACOES[nome];
	if (!(await pode(acao.permissao, req))) return semPermissao(res, `${acao.verbo} ${nome === 'estornar' || nome === 'cancelar' ? 'pedidos' : 'orçamentos e ordens de serviço'} de venda`, acao.permissao);
	const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
	const motivo = String((req.body && req.body.motivo) || '').trim();
	if (acao.motivo && !motivo) return res.status(422).json({ message: `Informe o motivo para ${acao.verbo}.`, erros: [`Informe o motivo para ${acao.verbo}.`] });
	if (motivo.length > 500) return res.status(422).json({ message: 'O motivo deve ter até 500 caracteres.', erros: ['O motivo deve ter até 500 caracteres.'] });
	// MOTIVO_EXCLUIR_REPROVAR_ORC: a reprovação exige um motivo com pelo menos 10 caracteres
	if (nome === 'reprovar' && (await regrasVenda.regrasTela(req)).motivo_exclusao_reprovacao && motivo.length < 10) {
		const m = 'É preciso informar um motivo para a reprovação, com pelo menos 10 caracteres.';
		return res.status(422).json({ message: m, erros: [m] });
	}
	const supervisor = !!req.restrito || helper.ehSupervisor(req.supervisor);
	const parametros = nome === 'estornar' ? await regrasVenda.sistema(req) : {};
	let avisoSupervisor = '';
	// Contrato com o módulo Pedagógico: os títulos nasceram ao autorizar o pedido de faturamento e saem no estorno
	const pedagogico = nome === 'estornar' && await require('../../utils/modulos_cliente').ativo('pedagogico');
	let titulosExcluidos = [];

	const quando = agora();
	const usuario = Number(req.userId) || 0;
	let antes = null;
	const resultado = await db_principal.transaction(async (transaction) => {
		const r = codigo ? await registroParaAcao(codigo, transaction) : null;
		if (!r || !(await podeVer(req, r))) return { status: 404, message: 'Registro de venda não encontrado.' };
		const nomeReg = `${entidade(r).replace(' de venda', '')} ${codigo}`;
		// Contrato: cancelar é a ação própria (motivo do cadastro, títulos em aberto e multa: POST /:id/contrato/cancelar)
		if (ehContrato(r) && nome === 'cancelar') {
			return { status: 409, message: `Use "Cancelar contrato" para o contrato ${codigo}: ele pede o motivo do cadastro de motivos e trata os títulos em aberto.` };
		}
		if (!acao.de.includes(r.situacao)) {
			return { status: 409, message: `Não é possível ${acao.verbo}: ${nomeReg.toLowerCase()} está ${String(SITUACOES[r.situacao] || r.situacao).toLowerCase()}. Atualize a tela.` };
		}
		if ((nome === 'estornar' || nome === 'cancelar') && numero(r.faturado) > 0) {
			return { status: 409, message: `Não é possível ${acao.verbo}: o pedido ${codigo} já tem itens ou parcelas faturados. Cancele ou devolva a nota fiscal antes.` };
		}
		const separado = r.separacao !== 'N' || numero(r.separado) > 0;
		if (nome === 'cancelar' && separado) {
			return { status: 409, message: `Não é possível cancelar: o pedido ${codigo} já teve produtos separados. Estorne a separação antes de cancelar.` };
		}
		if (nome === 'estornar' && separado && !(await pode(PERMISSAO.estornar_separado, req))) {
			return { status: 403, negado: true };
		}
		// ESTORNAR_PEDIDO_DESTACADO / _PRONTA_ENTREGA = N: só o supervisor estorna pedido destacado ou em pronta-entrega
		if (nome === 'estornar') {
			for (const [campo, param, rotulo] of [['destacar', 'ESTORNAR_PEDIDO_DESTACADO', 'destacado'], ['pronta_entrega', 'ESTORNAR_PEDIDO_PRONTA_ENTREGA', 'em pronta-entrega']]) {
				if (String(r[campo]).toUpperCase() !== 'S' || String(parametros[param] || 'S').toUpperCase() === 'S') continue;
				if (!supervisor) {
					return { status: 409, message: `O pedido ${codigo} está ${rotulo} e os parâmetros do sistema não permitem estorná-lo. Só um supervisor pode estornar este pedido.` };
				}
				avisoSupervisor += ` Supervisor estornou pedido ${rotulo}.`;
			}
		}
		// Estorno do pedido de faturamento (u_consultacontrato.pas MovPedidoFaturamento): apaga os títulos do contrato. Título
		// pago, em remessa, com boleto registrado ou agrupado impede (o desktop só conferia o pago).
		if (pedagogico && ehContrato(r)) {
			const servico = require('../../services/vendas/contrato_titulos');
			const t = await servico.abertos(codigo, transaction);
			const presos = [...t.baixados.map((x) => ({ ...x, motivo: 'já tem pagamento (estorne a baixa antes)' })), ...t.impedem];
			if (presos.length) return { status: 409, erros: presos.map((x) => `Título ${x.documento} ${x.motivo}.`), message: `O contrato ${codigo} não foi estornado e nenhum título foi excluído:<br>• ${servico.textoImpedem(presos)}` };
			await servico.excluirAbertos(t.emAberto.map((x) => Number(x.codigo)), transaction);
			titulosExcluidos = t.emAberto.map((x) => x.documento);
		}
		antes = r;

		const sets = ['SITUACAO = :para'];
		if (nome === 'cancelar') sets.push('DATA_CANCELAMENTO = :data');
		await executar(`UPDATE ${P()}_principal.cad_orca SET ${sets.join(', ')} WHERE CODIGO = :codigo AND SITUACAO IN (:de)`,
			{ para: acao.para, data: quando.data, hora: quando.hora, codigo, de: acao.de }, transaction);
		if (acao.motivo) await gravarObservacao(codigo, usuario, `${acao.motivo} : ${motivo}`, quando, transaction);
		// Pedido da loja Magento 2 (empresa processada pela web): pendência para cancelar na loja, sem chamar a loja aqui
		if (nome === 'cancelar') await require('../../services/integracao/magento2/retorno').aoCancelarPedido(codigo, transaction);
		// Pedido da Loja Integrada (empresa processada pela web): idem, situação pedido_cancelado na loja pela fila
		if (nome === 'cancelar') await require('../../services/integracao/lojaintegrada/retorno').aoCancelarPedido(codigo, transaction);
		// Pedido da Mercos: pendência para cancelar na Mercos (fila da empresa: web ou desktop)
		if (nome === 'cancelar') await require('../../services/integracao/mercos/retorno').aoCancelarPedido(codigo, transaction);
		// Pedido da AnyMarket (empresa processada pela web): idem, CANCELED na AnyMarket pela fila
		if (nome === 'cancelar') await require('../../services/integracao/anymarket/retorno').aoCancelarPedido(codigo, transaction);
		return { status: 200 };
	});
	if (resultado.negado) return semPermissao(res, 'estornar pedidos que já tiveram produtos separados', PERMISSAO.estornar_separado);
	if (resultado.status !== 200) return res.status(resultado.status).json({ message: resultado.message, ...(resultado.erros ? { erros: resultado.erros } : {}) });

	const depois = { situacao: SITUACOES[acao.para], motivo, ...(titulosExcluidos.length ? { titulos_excluidos: titulosExcluidos.join(', ') } : {}) };
	if (nome === 'cancelar') depois.data_cancelamento = dataBr(quando.data);
	await auditoria.registrar(req, {
		...LOG, entidade: entidade(antes), registroId: codigo, acao: 'A',
		antes: {
			situacao: SITUACOES[antes.situacao], motivo: '', ...(titulosExcluidos.length ? { titulos_excluidos: '' } : {}),
			data_pedido: dataBr(antes.data_pedido), data_aprovacao: dataBr(antes.data_aprovacao), data_cancelamento: dataBr(antes.data_cancelamento),
		},
		depois: { data_pedido: dataBr(antes.data_pedido), data_aprovacao: dataBr(antes.data_aprovacao), data_cancelamento: dataBr(antes.data_cancelamento), ...depois },
		descricao: `nº ${codigo} ${acao.feito} pelo MaestriaTech${avisoSupervisor}`,
	});
	// Nome depois da ação (aprovado vira pedido; estornado volta a orçamento/OS), com a concordância de "ordem de serviço"
	const nomeDepois = entidade({ ...antes, situacao: acao.para }).replace(' de venda', '');
	const feito = nomeDepois.startsWith('Ordem') ? acao.feito.replace(/o$/, 'a') : acao.feito;
	const avisoTitulos = titulosExcluidos.length ? ` ${titulosExcluidos.length} título(s) em aberto excluído(s).` : '';
	res.json({ message: `${nomeDepois} ${codigo} ${feito}.${avisoTitulos}`, codigo, situacao: acao.para });
}

for (const nome of Object.keys(ACOES)) {
	module.exports[nome] = async function (req, res) {
		try {
			await mudarSituacao(req, res, nome);
		} catch (erro) {
			console.error(`Erro ao ${ACOES[nome].verbo} registro de venda:`, erro);
			if (!res.headersSent) res.status(500).json({ message: `Erro ao ${ACOES[nome].verbo}. Nada foi gravado.` });
		}
	};
}

/** POST /pedidos_venda/:id/aprovar — "Finalizar (converter em pedido)": a rotina do "Salvar e finalizar". */
module.exports.aprovar = (req, res) => require('./pedido_venda_gravacao').finalizar(req, res);

/**
 * Troca o status (cad_orca.STATUS) com o registro em log_status no formato do desktop e a auditoria. Usada pela rota
 * de status e pelas trocas automáticas (ex.: assinatura eletrônica, ALTERA_STATUS da integração D4Sign).
 * opcoes.verificarAcesso = false dispensa o "ver de outros"/filial (troca feita pelo sistema, não pelo usuário);
 * opcoes.apelido = quem aparece no log_status quando não há usuário (retorno da plataforma).
 * Devolve { status: 200|404|422, message, igual, descricao }.
 */
async function trocarStatus(req, codigo, status, { verificarAcesso = true, apelido, origem = '' } = {}) {
	const [novo] = status ? await consultar(`
		SELECT CODIGO AS codigo, TRIM(DESCRICAO) AS descricao, EXIBIR_EM_ORCAMENTOS AS orcamentos, EXIBIR_EM_PEDIDOS AS pedidos
		  FROM ${P()}_publico.cad_status WHERE CODIGO = :status`, { status }) : [];
	if (!novo) return { status: 422, message: 'Escolha um status válido.' };

	const usuario = Number(req.userId) || 0;
	const quem = apelido !== undefined ? { apelido } : await apelidoUsuario(usuario);
	let antes = null;
	const resultado = await db_principal.transaction(async (transaction) => {
		const r = codigo ? await registroParaAcao(codigo, transaction) : null;
		if (!r || (verificarAcesso && !(await podeVer(req, r)))) return { status: 404, message: 'Registro de venda não encontrado.' };
		const pedido = ehContrato(r) ? contratoFinalizado(r) : entidade(r) === 'Pedido de venda';
		if ((pedido && novo.pedidos === 'N') || (!pedido && novo.orcamentos === 'N')) {
			return { status: 422, message: `O status "${novo.descricao}" não é usado em ${pedido ? 'pedidos' : 'orçamentos e ordens de serviço'}.` };
		}
		if (Number(r.status) === status) return { status: 200, igual: true };
		antes = r;
		await executar(`UPDATE ${P()}_principal.cad_orca SET STATUS = :status WHERE CODIGO = :codigo`, { status, codigo }, transaction);
		// Linha do "Log de status" pela rotina única (services/vendas/status_pedido.js): novo, anterior e origem
		await statusPedido.registrar(transaction, {
			codigo, de: Number(r.status) || 0, para: status, descricaoPara: novo.descricao, apelido: quem.apelido,
			computador: req.computadorAuditoria || 'MaestriaTech', origem: origem || 'alterado pelo usuário',
		});
		// Pedido da Mercos: pendência para enviar o status novo (só vai o status marcado "Site")
		await require('../../services/integracao/mercos/retorno').aoTrocarStatus(codigo, transaction);
		return { status: 200 };
	});
	if (resultado.status !== 200 || resultado.igual) return { ...resultado, descricao: novo.descricao };

	const [anterior] = antes.status > 0 ? await consultar(`SELECT TRIM(DESCRICAO) AS d FROM ${P()}_publico.cad_status WHERE CODIGO = :s`, { s: antes.status }) : [];
	await auditoria.registrar(req, {
		...LOG, entidade: entidade(antes), registroId: codigo, acao: 'A',
		antes: { status: anterior ? anterior.d : '' }, depois: { status: novo.descricao },
		descricao: `nº ${codigo}`,
	});
	return { status: 200, descricao: novo.descricao };
}

/**
 * PUT /pedidos_venda/:id/status { status } — troca só o status (cad_orca.STATUS), com o registro em log_status
 * no mesmo formato do desktop. Os demais dados do registro não são tocados.
 */
module.exports.status = async function (req, res) {
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		// Contrato: 017.56 (Alterar status do contrato manualmente); demais: 017.53
		const [tipoReg] = codigo ? await consultar(`SELECT TIPO AS tipo FROM ${P()}_principal.cad_orca WHERE CODIGO = :codigo`, { codigo }) : [];
		const permStatus = ehContrato(tipoReg) ? PERMISSAO.alterar_status_contrato : PERMISSAO.alterar_status;
		if (!(await pode(permStatus, req))) return semPermissao(res, ehContrato(tipoReg) ? 'alterar o status de contratos' : 'alterar o status de orçamentos, ordens de serviço e pedidos', permStatus);
		const status = parseInt(req.body && req.body.status, 10) || 0;
		const resultado = await trocarStatus(req, codigo, status);
		if (resultado.status !== 200) return res.status(resultado.status).json({ message: resultado.message, ...(resultado.status === 422 ? { erros: [resultado.message] } : {}) });
		if (resultado.igual) return res.json({ message: 'O status já era esse; nada mudou.', codigo, status });
		res.json({ message: `Status alterado para "${resultado.descricao}".`, codigo, status, status_nome: resultado.descricao });
	} catch (erro) {
		console.error('Erro ao alterar status de venda:', erro);
		res.status(500).json({ message: 'Erro ao alterar o status. Nada foi gravado.' });
	}
};

// Partes do orçamento apagadas junto com ele (as demais tabelas ligadas por chave estrangeira bloqueiam a exclusão)
// Tabelas filhas apagadas junto (pela coluna ORCAMENTO; comis_orca liga pelo COD_PED). comis_orca e a separação de lotes
// (lotes_series_orca, pela rotina única de estoque) entraram na revisão do banco de 18/12/2026: ficavam órfãs.
const PARTES = ['pro_orca', 'ser_orca', 'par_orca', 'obs_orc', 'grad_orca', 'hist_orc', 'vend_orca', 'comp_orca'];
const PARTES_POR_PEDIDO = ['comis_orca'];

/**
 * DELETE /pedidos_venda/:ids (lista separada por vírgula) — só orçamentos e OS em aberto ou reprovados, sem nada
 * faturado ou separado. Tudo ou nada: se algum não puder, nenhum é excluído e a resposta 409 lista os motivos.
 */
module.exports.excluir = async function (req, res) {
	try {
		if (!(await pode(PERMISSAO.excluir, req))) return semPermissao(res, 'excluir orçamentos e ordens de serviço', PERMISSAO.excluir);
		const codigos = [...new Set(String(req.params.ids || '').split(',').map((c) => Number(helper.verificarDecodificarPk(c)) || 0).filter((c) => c > 0))];
		if (!codigos.length) return res.status(422).json({ message: 'Informe os registros a excluir.' });
		// MOTIVO_EXCLUIR_REPROVAR_ORC: a exclusão exige um motivo (pelo menos 10 caracteres), gravado no log como no desktop
		const motivo = String((req.body && req.body.motivo) || req.query.motivo || '').trim().slice(0, 500);
		if ((await regrasVenda.regrasTela(req)).motivo_exclusao_reprovacao && motivo.length < 10) {
			const m = 'É preciso informar um motivo para a exclusão, com pelo menos 10 caracteres.';
			return res.status(422).json({ message: m, erros: [m] });
		}

		// Contratos: exclusão própria (títulos em aberto, adendos, renovação; tudo ou nada) em contrato_venda.js
		const [tipos] = await consultar(`SELECT SUM(TIPO = '4') contratos, COUNT(*) total FROM ${P()}_principal.cad_orca WHERE CODIGO IN (:codigos)`, { codigos });
		if (Number(tipos && tipos.contratos) > 0) {
			if (Number(tipos.contratos) !== Number(tipos.total)) return res.status(422).json({ message: 'Exclua os contratos separados dos orçamentos e pedidos.' });
			return require('./contrato_venda').excluir(req, res, codigos, motivo);
		}
		const bloqueados = [];
		const registros = [];
		for (const codigo of codigos) {
			const r = await registroParaAcao(codigo);
			if (!r || !(await podeVer(req, r))) { bloqueados.push({ codigo, motivo: 'não encontrado' }); continue; }
			if (!['EA', 'RE'].includes(r.situacao) || entidade(r) === 'Pedido de venda') {
				bloqueados.push({ codigo, motivo: `${String(SITUACOES[r.situacao] || r.situacao).toLowerCase()} — só orçamentos e OS em aberto ou reprovados podem ser excluídos` });
			} else if (numero(r.faturado) > 0 || numero(r.separado) > 0) {
				bloqueados.push({ codigo, motivo: 'tem itens faturados ou separados' });
			} else {
				registros.push(r);
			}
		}
		if (bloqueados.length) {
			return res.status(409).json({ message: codigos.length > 1 ? 'Nenhum registro foi excluído.' : 'O registro não foi excluído.', bloqueados });
		}

		try {
			await db_principal.transaction(async (transaction) => {
				for (const tabela of PARTES) {
					await executar(`DELETE FROM ${P()}_principal.${tabela} WHERE ORCAMENTO IN (:codigos)`, { codigos }, transaction);
				}
				for (const tabela of PARTES_POR_PEDIDO) {
					await executar(`DELETE FROM ${P()}_principal.${tabela} WHERE COD_PED IN (:codigos)`, { codigos }, transaction);
				}
				for (const orcamento of codigos) await estoque.apagarReservaLotesOrca({ orcamento }, { transaction, req });
				// Anexos (anexo_pedido sai pela chave estrangeira; o arquivo em anexo ficaria sem vínculo): só os exclusivos do registro
				await executar(`DELETE a FROM ${P()}_principal.anexo a JOIN ${P()}_principal.anexo_pedido v ON v.ANEXO_ID = a.ID
					WHERE v.PEDIDO_ID IN (:codigos) AND NOT EXISTS (SELECT 1 FROM ${P()}_principal.anexo_pedido o WHERE o.ANEXO_ID = a.ID AND o.PEDIDO_ID NOT IN (:codigos))`, { codigos }, transaction);
				await executar(`DELETE FROM ${P()}_principal.cad_orca WHERE CODIGO IN (:codigos)`, { codigos }, transaction);
			});
		} catch (erro) {
			// Chave estrangeira de outro cadastro (lote de produção, empenho, contrato filho...): nada foi excluído
			if (erro && erro.parent && erro.parent.errno === 1451) {
				const tabela = (String(erro.parent.sqlMessage || '').match(/`[^`]+`\.`([^`]+)`, CONSTRAINT/) || [])[1] || 'outro cadastro';
				return res.status(409).json({
					message: codigos.length > 1 ? 'Nenhum registro foi excluído.' : 'O registro não foi excluído.',
					bloqueados: [{ codigo: codigos.join(', '), motivo: `está ligado a ${tabela} no MaestriaTech desktop` }],
				});
			}
			throw erro;
		}

		for (const r of registros) {
			await auditoria.registrar(req, {
				...LOG, entidade: entidade(r), registroId: r.codigo, acao: 'E',
				antes: { situacao: SITUACOES[r.situacao] }, descricao: `nº ${r.codigo}${motivo ? ` - Motivo da exclusão : ${motivo}` : ''}`,
			});
		}
		res.json({ message: codigos.length > 1 ? `${codigos.length} registros excluídos.` : `Registro ${codigos[0]} excluído.` });
	} catch (erro) {
		console.error('Erro ao excluir registros de venda:', erro);
		res.status(500).json({ message: 'Erro ao excluir. Nada foi excluído.' });
	}
};

/**
 * GET /pedidos_venda/:id — cabeçalho, cliente, produtos, serviços, parcelas, observações, histórico de status,
 * o que bloqueia cada ação e as permissões do usuário.
 */
module.exports.read = async function (req, res) {
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const [c] = codigo ? await consultar(`
			SELECT c.CODIGO AS codigo, c.TIPO AS tipo, c.FILIAL AS filial, COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ) AS empresa,
			       c.SITUACAO AS situacao, DATE_FORMAT(c.DATA_CADASTRO, '%Y-%m-%d') AS data_cadastro, c.HORA_CADASTRO AS hora_cadastro,
			       ${dataSql('c.DATA_PEDIDO', 'data_pedido')}, ${dataSql('c.DATA_APROV', 'data_aprovacao')},
			       ${dataSql('c.PREVISAO_ENTREGA', 'previsao_entrega')}, ${dataSql('c.DATA_VALIDADE', 'data_validade')},
			       ${dataSql('c.DATA_CANCELAMENTO', 'data_cancelamento')}, ${dataSql('c.DATA_ENTREGA', 'data_entrega')},
			       ${dataSql('c.DATA_INICIO', 'data_inicio')}, ${dataSql('c.DATA_TERMINO', 'data_termino')},
			       c.TOTAL_PRODUTOS AS total_produtos, c.TOTAL_SERVICOS AS total_servicos, c.DESC_PROD AS desconto_produtos, c.DESC_SERV AS desconto_servicos,
			       c.VALOR_FRETE AS frete, c.VALOR_SEGURO AS seguro, c.OUTRAS_DESPESAS AS outras_despesas, c.TOTAL_IPI AS ipi,
			       c.VALOR_ICMS_SUB AS icms_st, c.ISSQN AS iss, c.TOTAL_GERAL AS total_geral, c.FRETE AS tipo_frete,
			       c.CLIENTE AS cliente_codigo, TRIM(cl.NOME) AS cliente_nome, TRIM(cl.APELIDO) AS cliente_apelido, TRIM(cl.CPF) AS cliente_documento,
			       TRIM(cl.CIDADE) AS cliente_cidade, TRIM(cl.ESTADO) AS cliente_uf, TRIM(cl.CELULAR) AS cliente_celular,
			       TRIM(cl.TELEFONE_COM) AS cliente_telefone, TRIM(cl.EMAIL) AS cliente_email,
			       TRIM(c.ENDERECO_CLI) AS entrega_endereco, TRIM(c.NUMERO_CLI) AS entrega_numero, TRIM(c.COMPLEMENTO_CLI) AS entrega_complemento,
			       TRIM(c.BAIRRO_CLI) AS entrega_bairro, TRIM(c.CIDADE_CLI) AS entrega_cidade, TRIM(c.ESTADO_CLI) AS entrega_uf, TRIM(c.CEP_CLI) AS entrega_cep,
			       TRIM(c.CONTATO) AS contato, c.VENDEDOR AS vendedor_codigo, ${nomeColaborador('v')} AS vendedor_nome,
			       c.STATUS AS status_codigo, st.DESCRICAO AS status_nome, st.COR AS status_cor,
			       c.FORMA_PAGAMENTO AS forma_pagamento_codigo, fp.DESCRICAO AS forma_pagamento,
			       c.TIPO_PEDIDO AS tipo_pedido_codigo, tp.TIPO AS tipo_pedido_nome, c.TIPO_OS AS tipo_os_codigo, tos.DESCRICAO AS tipo_os_nome,
			       c.EXT_INT_OS AS os_local, c.TECNICO_ORCAMENTO_OS_ID AS tecnico_orcamento_codigo, ${nomeColaborador('t1')} AS tecnico_orcamento_nome,
			       c.TECNICO_EXECUCAO_OS_ID AS tecnico_execucao_codigo, ${nomeColaborador('t2')} AS tecnico_execucao_nome,
			       NULLIF(TRIM(c.ID_INTERNA), '') AS id_interna, c.SIT_SEPAR AS separacao,
			       c.TRANSACAO AS transacao_codigo, TRIM(tr.NOME) AS transacao_nome, c.CONSUMIDOR_FINAL AS consumidor_final,
			       c.INDICADOR_PRESENCA AS indicador_presenca_indice, c.TRIBUTOS AS tributos, c.VALOR_ICMS_REC AS icms_recolhido,
			       c.VALOR_FCPST AS fcp_st, IF(c.DESTACAR = 'S', 'S', 'N') AS destacar, IF(c.PRONTA_ENTREGA = 'S', 'S', 'N') AS pronta_entrega,
			       CONVERT(c.OBSERVACOES USING latin1) AS observacoes,
			       NULLIF(c.CRM, 0) AS crm, (SELECT op.DESCRICAO FROM ${P()}_principal.crm_oportunidade op WHERE op.ID_OPORTUNIDADE = c.CRM AND c.CRM > 0) AS crm_descricao
			  FROM ${P()}_principal.cad_orca c
			  LEFT JOIN ${P()}_principal.empresas e ON e.FILIAL = c.FILIAL
			  LEFT JOIN ${P()}_publico.cad_clie cl ON cl.CODIGO = c.CLIENTE
			  LEFT JOIN ${P()}_publico.cad_vend v ON v.CODIGO = c.VENDEDOR
			  LEFT JOIN ${P()}_publico.cad_vend t1 ON t1.CODIGO = c.TECNICO_ORCAMENTO_OS_ID AND c.TECNICO_ORCAMENTO_OS_ID > 0
			  LEFT JOIN ${P()}_publico.cad_vend t2 ON t2.CODIGO = c.TECNICO_EXECUCAO_OS_ID AND c.TECNICO_EXECUCAO_OS_ID > 0
			  LEFT JOIN ${P()}_publico.cad_status st ON st.CODIGO = c.STATUS AND c.STATUS > 0
			  LEFT JOIN ${P()}_publico.cad_fpgt fp ON fp.CODIGO = c.FORMA_PAGAMENTO AND c.FORMA_PAGAMENTO > 0
			  LEFT JOIN ${P()}_publico.tipos_pedidos tp ON tp.CODIGO = c.TIPO_PEDIDO AND c.TIPO_PEDIDO > 0
			  LEFT JOIN ${P()}_publico.tipos_os tos ON tos.CODIGO = c.TIPO_OS AND c.TIPO_OS > 0
			  LEFT JOIN ${P()}_principal.transacoes tr ON tr.FILIAL = c.FILIAL AND tr.CODIGO = c.TRANSACAO AND c.TRANSACAO > 0
			 WHERE c.CODIGO = :codigo`, { codigo }) : [];
		const resumo = c ? await registroParaAcao(codigo) : null;
		if (!c || !(await podeVer(req, resumo))) return res.status(404).json({ message: 'Registro de venda não encontrado.' });

		// A mesma permissão de consulta da tela em que o registro aparece
		const consulta = permissaoConsulta(c);
		if (!(await pode(consulta, req))) return semPermissao(res, `consultar ${entidade(c).toLowerCase()}`, consulta);

		// Previsão de viagem (chamado 51693): o frete do CIF está embutido no unitário (como o desktop); vai à parte em
		// frete_unitario para o formulário mostrar o unitário sem frete
		const previsaoViagem = require('../../services/vendas/previsao_viagem');
		const estPrevisao = await previsaoViagem.estrutura();
		const [itens, servicos, parcelas, observacoes, historico] = await Promise.all([
			consultar(`
				SELECT p.SEQUENCIA AS sequencia, p.PRODUTO AS produto_codigo, TRIM(d.DESCRICAO) AS descricao, TRIM(p.COMPLEMENTO) AS complemento,
				       TRIM(p.UNIDADE) AS unidade, p.ITEM_UNID AS item_unid, p.QUANTIDADE AS quantidade, p.UNITARIO AS unitario, p.DESCONTO AS desconto,
				       ${estPrevisao.tabelas ? 'COALESCE(p.VALOR_PREVISAO_FRETE_UNITARIO, 0)' : '0'} AS frete_unitario,
				       p.QTDE_SEPARADA AS separado, p.QTDE_MOV AS movimentado, p.QTDE_FATURADA AS faturado
				  FROM ${P()}_principal.pro_orca p
				  LEFT JOIN ${P()}_publico.cad_prod d ON d.CODIGO = p.PRODUTO
				 WHERE p.ORCAMENTO = :codigo ORDER BY p.SEQUENCIA`, { codigo }),
			consultar(`
				SELECT s.SEQUENCIA AS sequencia, s.SERVICO AS servico_codigo, TRIM(d.APLICACAO) AS descricao, TRIM(s.COMPLEMENTO) AS complemento,
				       s.QUANTIDADE AS quantidade, s.UNITARIO AS unitario, s.DESCONTO AS desconto, s.QTDE_FATURADA AS faturado
				  FROM ${P()}_principal.ser_orca s
				  LEFT JOIN ${P()}_publico.cad_serv d ON d.CODIGO = s.SERVICO
				 WHERE s.ORCAMENTO = :codigo ORDER BY s.SEQUENCIA`, { codigo }),
			consultar(`
				SELECT p.PARCELA AS parcela, p.VALOR AS valor, DATE_FORMAT(p.VENCIMENTO, '%Y-%m-%d') AS vencimento, r.NOME AS tipo_recebimento,
				       p.TIPO_RECEB AS tipo_recebimento_codigo, p.FATURADO AS faturado
				  FROM ${P()}_principal.par_orca p
				  LEFT JOIN ${P()}_financeiro.tip_rece r ON r.CODIGO = p.TIPO_RECEB
				 WHERE p.ORCAMENTO = :codigo ORDER BY p.PARCELA`, { codigo }),
			consultar(`
				SELECT o.OBSERVACAO AS texto, DATE_FORMAT(o.DATA_CADASTRO, '%Y-%m-%d') AS data, o.HORA_CADASTRO AS hora, ${nomeColaborador('v')} AS usuario
				  FROM ${P()}_principal.obs_orc o
				  LEFT JOIN ${P()}_publico.cad_vend v ON v.CODIGO = o.USUARIO
				 WHERE o.ORCAMENTO = :codigo ORDER BY o.CODIGO DESC`, { codigo }),
			consultar(`
				SELECT DATE_FORMAT(l.DATA, '%Y-%m-%d') AS data, l.HORA AS hora, TRIM(l.APELIDO) AS usuario, TRIM(l.COMPUTADOR) AS computador,
				       l.STATUS AS status_codigo, st.DESCRICAO AS status_nome, st.COR AS status_cor
				  FROM ${P()}_xlog.log_status l
				  LEFT JOIN ${P()}_publico.cad_status st ON st.CODIGO = l.STATUS
				 WHERE l.ORC_OS_PED = :codigo ORDER BY l.CODIGO DESC LIMIT 100`, { codigo }),
		]);

		const faturado = numero(resumo.faturado) > 0;
		const separado = resumo.separacao !== 'N' || numero(resumo.separado) > 0;
		const total = (q, u, d) => arred(numero(q) * numero(u) - numero(d));
		// Etapa 6 do cálculo de impostos: transação, consumidor final e presença no código da NF-e (o banco guarda o índice
		// do desktop: 6 → 9)
		const { transacao_codigo: transacaoCodigo, transacao_nome: transacaoNome, indicador_presenca_indice: presencaIndice, ...cabecalho } = c;
		// Oportunidade do CRM que gerou o registro (cad_orca.CRM; Etapa 3b das oportunidades): o formulário mostra o vínculo
		const { ehRtf, rtfParaTexto } = require('../../utils/rtf_texto');
		const crmDescricao = c.crm_descricao ? String(ehRtf(c.crm_descricao) ? rtfParaTexto(c.crm_descricao) : c.crm_descricao).trim() : '';
		res.json({
			...cabecalho,
			crm: Number(c.crm) > 0 ? Number(c.crm) : null,
			crm_descricao: Number(c.crm) > 0 ? crmDescricao : null,
			transacao: Number(transacaoCodigo) > 0 ? { codigo: Number(transacaoCodigo), nome: transacaoNome || '' } : null,
			consumidor_final: c.consumidor_final === 'S' ? 'S' : 'N',
			indicador_presenca: require('../../services/vendas/pedido_impostos').presencaParaTela(presencaIndice),
			tributos: c.tributos === 'N' ? 'N' : 'S',
			tipo_nome: TIPOS[c.tipo] || c.tipo,
			entidade: entidade(c),
			situacao_nome: SITUACOES[c.situacao] || c.situacao,
			// "Aprovado pelo cliente" (017.26), para os selos da visualização como na prévia: só no orçamento/OS em aberto
			// (no pedido a DATA_APROV é a da finalização)
			aprovado_cliente_em: c.situacao === 'EA' && !ehContrato(c) ? (c.data_aprovacao || null) : null,
			// Aguardando aprovação (Mais ações > Solicitar aprovação, pedido_venda_aprovacao.js): S/N, para a barra da visualização
			aguardando_aprovacao: (await require('./pedido_venda_aprovacao').aguardando({ ...c, status: c.status_codigo ?? c.status }).catch(() => false)) ? 'S' : 'N',
			observacoes: String(c.observacoes || '').replace(/\0/g, '').trim(),
			...Object.fromEntries(['total_produtos', 'total_servicos', 'desconto_produtos', 'desconto_servicos', 'frete', 'seguro', 'outras_despesas', 'ipi', 'icms_st', 'iss', 'total_geral', 'icms_recolhido', 'fcp_st']
				.map((k) => [k, numero(c[k])])),
			itens: itens.map((i) => ({ ...i, quantidade: numero(i.quantidade), unitario: arred(i.unitario, 4), frete_unitario: arred(i.frete_unitario, 7),
				// sem o frete da previsão de viagem, a partir do gravado exato (o unitário acima vem arredondado em 4 casas)
				unitario_sem_frete: arred(numero(i.unitario) - numero(i.frete_unitario), 7), desconto: numero(i.desconto),
				separado: numero(i.separado), movimentado: numero(i.movimentado), faturado: numero(i.faturado), total: total(i.quantidade, i.unitario, i.desconto) })),
			servicos: servicos.map((s) => ({ ...s, quantidade: numero(s.quantidade), unitario: arred(s.unitario, 4), desconto: numero(s.desconto),
				faturado: numero(s.faturado), total: total(s.quantidade, s.unitario, s.desconto) })),
			parcelas: parcelas.map((p) => ({ ...p, valor: numero(p.valor) })),
			// Previsão de viagem gravada (null sem previsão) e se ela está ligada (parâmetro "Previsão de viagens" e as tabelas)
			previsao_viagem: estPrevisao.tabelas && String(c.tipo) === '1' ? await previsaoViagem.ler(codigo) : null,
			previsao_viagem_ativa: String(c.tipo) === '1' ? await previsaoViagem.ativa() : false,
			// ?formulario=1: dados do formulário de edição/visualização do SAX Web (cadastros mesmo inativos; ver pedido_venda_formulario.js)
			...(String(req.query.formulario || '') === '1' ? { formulario: await formularioVenda.carregar(codigo) } : {}),
			// Contrato: vigência, cobrança, partes, adendos, títulos e o que a tela pode fazer (empresa Educação = só consulta)
			...(ehContrato(c) ? { contrato: await require('./contrato_venda').dadosDoContrato(codigo, c) } : {}),
			// Crédito aprovado na conta corrente do vendedor (464.11): o formulário avisa que mudar os itens o retira
			credito_conta_corrente: await require('../../services/vendas/conta_corrente_vendedor/aprovacao').valorAprovado(codigo),
			observacoes_adicionais: observacoes,
			historico_status: historico,
			faturado,
			separado,
			// Proteção contra alteração simultânea: o formulário guarda e manda de volta no PUT (services/vendas/pedido_versao.js)
			versao: (await pedidoVersao.calcular(codigo) || {}).versao || null,
			permissoes: await permissoesDoUsuario(req),
		});
	} catch (erro) {
		console.error('Erro ao consultar registro de venda:', erro);
		res.status(500).json({ message: 'Erro ao consultar o registro de venda.' });
	}
};

module.exports.TELAS = TELAS;
module.exports.SITUACOES = SITUACOES;

// Auxiliares usados pela gravação do formulário (pedido_venda_gravacao.js)
module.exports.interno = {
	PERMISSAO, SITUACOES, LOG, consultar, executar, pode, semPermissao, entidade, agora, paraLatin1, dataBr, numero, arred,
	registroParaAcao, podeVer, apelidoUsuario, gravarObservacao, ehContrato, contratoFinalizado, permissaoConsulta, TIPOS,
	trocarStatus, consultaDaTela, filtrosDaTela,
};
