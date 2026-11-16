const Op = require('sequelize').Op;
const Sequelize = require('sequelize');
const { QueryTypes } = require('sequelize');
const Projeto = require('../../models/geral/projeto');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { emUso, referenciaBloqueada } = require('../../utils/usos');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const parametros = require('../../utils/parametros_cliente');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtrosProjeto = require('./projeto_filtros');
const projuris = require('../../utils/projuris_campo');

/*
 * Financeiro > Cadastros > Projetos (obras) — publico.projeto, o mesmo cadastro do desktop (u_cadastroprojeto.pas).
 * O SAX Web cobre o essencial para o projeto servir de obra (contas a pagar, alçadas de aprovação): descrição,
 * cliente, centro de custo, responsável, datas, situação e observação. Os demais campos do desktop (esforço,
 * custos, receitas, status, cidades, interessados, simulador...) não são tocados ao alterar.
 *
 * Gravação como no desktop: DATA_CADASTRO = hoje na inclusão; "sem vínculo" = 0 no cliente e no centro de custo
 * e NULL no responsável. A observação é a aba "Descrição" do desktop (OBS_DESCRICAO, blob em cp1252); OBS_GERAL
 * não aparece no desktop e fica como está.
 */

// Cadastros > Colaboradores > Configurar Permissões > Financeiro > Cadastros > 1023 - Projetos (obras)
const PERMISSAO_NOVO = '1023.02';
const PERMISSAO_ALTERAR = '1023.03';
const PERMISSAO_EXCLUIR = '1023.04';
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Cadastros &gt; 1023 - Projetos (obras)';

const FINANCEIRO = bancoEmpresa.banco('financeiro');
const PRINCIPAL = bancoEmpresa.banco('principal');
const PUBLICO = bancoEmpresa.banco('publico');

const ORDENACOES = {
	id_projeto: 'id_projeto', codigo: 'id_projeto', descricao: 'descricao', ativo: 'ativo', data_cadastro: 'data_cadastro',
	data_inicio_estimado: 'data_inicio_estimado', data_fim_estimado: 'data_fim_estimado', data_inicio_real: 'data_inicio_real',
	data_fim_real: 'data_fim_real', rece_estimado: 'rece_estimado',
	nome_cliente: Sequelize.literal('nome_cliente'), nome_responsavel: Sequelize.literal('nome_responsavel'),
	nome_centro_custo: Sequelize.literal('nome_centro_custo'), qtd_lancamentos: Sequelize.literal('qtd_lancamentos'),
};

// Nomes dos vínculos e lançamentos do projeto (contas a pagar e a receber das empresas liberadas para o usuário;
// filial: condição de filiais_usuario sobre o apelido "x")
const EXTRAS = (filial = '') => [
	[Sequelize.literal(filtrosProjeto.NOME.cliente()), 'nome_cliente'],
	[Sequelize.literal(filtrosProjeto.NOME.responsavel()), 'nome_responsavel'],
	[Sequelize.literal(filtrosProjeto.NOME.centro()), 'nome_centro_custo'],
	[Sequelize.literal(`((SELECT COUNT(*) FROM ${FINANCEIRO}.ct_pagar x WHERE x.ID_PROJETO = projeto.ID_PROJETO${filial}) + (SELECT COUNT(*) FROM ${FINANCEIRO}.ct_receb x WHERE x.ID_PROJETO = projeto.ID_PROJETO${filial}))`), 'qtd_lancamentos'],
];

// Onde o projeto é usado (sem chave estrangeira: o desktop grava 0/NULL para "sem projeto"). Bloqueia a exclusão (409).
// Inclui os dados do próprio projeto no desktop (atividades, cidades, clientes vinculados e interessados).
const USOS = () => [
	{ nome: 'conta(s) a pagar', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO}.ct_pagar WHERE ID_PROJETO = :codigo` },
	{ nome: 'conta(s) a receber', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO}.ct_receb WHERE ID_PROJETO = :codigo` },
	{ nome: 'lançamento(s) de conta', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO}.mv_conta WHERE ID_PROJETO = :codigo` },
	{ nome: 'rateio(s) de título', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO}.ct_rateio WHERE PROJETO_ID = :codigo` },
	{ nome: 'comissão(ões)', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO}.contas_comis WHERE PROJETO_ID = :codigo` },
	{ nome: 'regra(s) de alçada', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO}.alcada_regra WHERE PROJETO_ID = :codigo` },
	{ nome: 'aprovador(es) de alçada', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO}.alcada_aprovador WHERE PROJETO_ID = :codigo` },
	{ nome: 'aprovação(ões) de título', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO}.aprovacao_titulo WHERE PROJETO_ID = :codigo` },
	{ nome: 'orçamento(s)/pedido(s)', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.cad_orca WHERE :codigo IN (ID_PROJETO, PROJETO_SERVICO_ID)` },
	{ nome: 'compra(s)', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.cad_comp WHERE PROJETO_ID = :codigo` },
	{ nome: 'transação(ões)', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.transacoes WHERE PROJETO_ID = :codigo` },
	{ nome: 'cenário(s)', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.cenarios WHERE ID_PROJETO = :codigo` },
	{ nome: 'repasse(s) financeiro(s)', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.repasse_financeiro_projetos WHERE PROJETO_ID = :codigo` },
	{ nome: 'apuração(ões) de direitos autorais', sql: `SELECT (SELECT COUNT(*) FROM ${PRINCIPAL}.direitosautorais_apurados WHERE PROJETO_ID = :codigo) + (SELECT COUNT(*) FROM ${PRINCIPAL}.direitosautorais_comissao WHERE PROJETO_ID = :codigo) qtd` },
	{ nome: 'item(ns) de importação de serviços', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.importacao_planilha_servicos_itens WHERE PROJETO_ID = :codigo` },
	{ nome: 'integração(ões) de correio', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.integracao_cliente_correio_api WHERE PROJETO_ID = :codigo` },
	{ nome: 'atividade(s) do projeto', sql: `SELECT COUNT(*) qtd FROM ${PUBLICO}.projeto_atividades WHERE LIG_ID_PROJETO = :codigo` },
	{ nome: 'cidade(s) do projeto', sql: `SELECT COUNT(*) qtd FROM ${PUBLICO}.projeto_cidades WHERE ID_PROJETO = :codigo` },
	{ nome: 'cliente(s) vinculado(s)', sql: `SELECT COUNT(*) qtd FROM ${PUBLICO}.projeto_cliente WHERE LIG_ID_PROJETO = :codigo` },
	{ nome: 'interessado(s)', sql: `SELECT COUNT(*) qtd FROM ${PUBLICO}.projeto_interessado WHERE LIG_ID_PROJETO = :codigo` },
	{ nome: 'item(ns) de resumo do projeto', sql: `SELECT COUNT(*) qtd FROM ${PUBLICO}.projeto_resumo_itens WHERE LIG_ID_PROJETO = :codigo` },
	{ nome: 'fornecedor(es)', sql: `SELECT COUNT(*) qtd FROM ${PUBLICO}.cad_forn WHERE :codigo IN (PROJETO_ID, PROJETO_SPLIT_ID)` },
	{ nome: 'produto(s)', sql: `SELECT COUNT(*) qtd FROM ${PUBLICO}.cad_prod WHERE ID_PROJETO = :codigo OR projeto = :codigo` },
	{ nome: 'grade(s)', sql: `SELECT COUNT(*) qtd FROM ${PUBLICO}.grades WHERE ID_PROJETO = :codigo` },
	{ nome: 'colaborador(es) (comissão)', sql: `SELECT COUNT(*) qtd FROM ${PUBLICO}.cad_vend WHERE COMISSAO_PROJETO_ID = :codigo` },
];

const ROTULOS = {
	descricao: 'Descrição', ativo: 'Situação', cliente: 'Cliente', centro_custo: 'Centro de custo', responsavel: 'Responsável',
	data_inicio_estimado: 'Início estimado', data_fim_estimado: 'Fim estimado', data_inicio_real: 'Início real', data_fim_real: 'Fim real',
	data_visita_tecnica: 'Visita técnica (VT)', data_survey: 'Survey', data_projeto: 'Projeto concluído',
	observacao: 'Observação', projuris_id: projuris.ROTULO,
};
const LOG = { tabela: 'projeto', entidade: 'Projeto (obra)', rotulos: ROTULOS };
const DATAS_IMPLANTACAO = ['data_visita_tecnica', 'data_survey', 'data_projeto'];

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao} projetos (obras).<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const consultar = (sql, replacements) => Projeto.sequelize.query(sql, { replacements, type: QueryTypes.SELECT });
const numero = (v) => (v === null || v === undefined || v === '' ? 0 : Number(v));
const dataValida = (v) => (v && /^\d{4}-\d{2}-\d{2}$/.test(String(v)) && String(v) > '1900-01-01' ? String(v).slice(0, 10) : null);

// Observação (blob) no mesmo código de página do desktop (Windows-1252)
const CP1252 = { 0x20AC: 0x80, 0x201A: 0x82, 0x0192: 0x83, 0x201E: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02C6: 0x88, 0x2030: 0x89, 0x0160: 0x8A, 0x2039: 0x8B, 0x0152: 0x8C, 0x017D: 0x8E, 0x2018: 0x91, 0x2019: 0x92, 0x201C: 0x93, 0x201D: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02DC: 0x98, 0x2122: 0x99, 0x0161: 0x9A, 0x203A: 0x9B, 0x0153: 0x9C, 0x017E: 0x9E, 0x0178: 0x9F };
function lerObservacao(valor) {
	if (valor === null || valor === undefined) return '';
	if (!Buffer.isBuffer(valor)) return String(valor);
	const inverso = Object.fromEntries(Object.entries(CP1252).map(([u, b]) => [b, Number(u)]));
	return Array.from(valor, (b) => String.fromCodePoint(inverso[b] || b)).join('');
}
function gravarObservacao(texto) {
	if (!texto) return null;
	const bytes = [];
	for (const ch of texto.replace(/\r?\n/g, '\r\n')) {
		const c = ch.codePointAt(0);
		bytes.push(c <= 0xFF ? c : (CP1252[c] || 0x3F));
	}
	return Buffer.from(bytes);
}

/** Regras do cadastro (parâmetros do desktop). */
async function regras() {
	const s = await parametros.sistema();
	return { exigir_responsavel: String(s.OBRIGATORIO_RESPONSAVEL_PROJETO || '').toUpperCase() === 'S' };
}

// Projeto com os nomes dos vínculos e a observação em texto, para a tela e o log
async function carregar(codigo, filial = '') {
	const projeto = await Projeto.unscoped().findOne({ where: { id_projeto: codigo }, attributes: { include: EXTRAS(filial) } });
	if (!projeto) return null;
	const p = projeto.get({ plain: true });
	p.observacao = lerObservacao(p.obs_descricao);
	delete p.obs_descricao;
	// Código no ProJuris (unidade de nível 2): fora do model, ver utils/projuris_campo.js
	return { ...p, ...(await lerImplantacao(codigo)), projuris_id: await projuris.ler(Projeto.sequelize, `${PUBLICO}.projeto`, 'ID_PROJETO', codigo) };
}

const rotulo = (p) => `${p.id_projeto} - ${String(p.descricao || '').trim()}`;
const dataBr = (v) => { const d = dataValida(v); return d ? d.split('-').reverse().join('/') : null; };
const vinculo = (codigo, nome) => (Number(codigo) > 0 ? `${codigo} - ${nome || '(não encontrado)'}` : '');
const paraLog = (p) => ({
	descricao: p.descricao,
	ativo: p.ativo === 'N' ? 'Inativo' : 'Ativo',
	cliente: vinculo(p.lig_id_cliente, p.nome_cliente),
	centro_custo: vinculo(p.id_centrocusto, p.nome_centro_custo),
	responsavel: vinculo(p.lig_id_responsavel, p.nome_responsavel),
	data_inicio_estimado: dataBr(p.data_inicio_estimado),
	data_fim_estimado: dataBr(p.data_fim_estimado),
	data_inicio_real: dataBr(p.data_inicio_real),
	data_fim_real: dataBr(p.data_fim_real),
	data_visita_tecnica: dataBr(p.data_visita_tecnica),
	data_survey: dataBr(p.data_survey),
	data_projeto: dataBr(p.data_projeto),
	observacao: p.observacao || '',
	projuris_id: p.projuris_id,
});

/**
 * Confere e monta os dados gravados pela tela. atual: projeto salvo (alteração), para só conferir o que mudou
 * e manter a forma de "sem vínculo" que já está gravada (0 ou NULL).
 */
async function montarDados(body, atual = null) {
	const problemas = [];
	const descricao = String(body.descricao || '').trim();
	if (!descricao) problemas.push('Informe a descrição');
	else if (descricao.length > 100) problemas.push('A descrição deve ter até 100 caracteres');
	else if (!atual || descricao.toUpperCase() !== String(atual.descricao || '').trim().toUpperCase()) {
		// Sem diferenciar maiúsculas de minúsculas; os repetidos que já existem ficam
		const where = [Sequelize.where(Sequelize.fn('UPPER', Sequelize.fn('TRIM', Sequelize.col('DESCRICAO'))), descricao.toUpperCase())];
		if (atual) where.push({ id_projeto: { [Op.ne]: atual.id_projeto } });
		const repetido = await Projeto.findOne({ where: { [Op.and]: where }, attributes: ['id_projeto'] });
		if (repetido) problemas.push(`Já existe um projeto com esta descrição (código ${repetido.id_projeto})`);
	}

	const cliente = numero(body.cliente_id);
	const centro = numero(body.centro_custo_id);
	const responsavel = numero(body.responsavel_id);
	const conferir = async (valor, anterior, sql, nome) => {
		if (!Number.isInteger(valor) || valor < 0) return problemas.push(`${nome}: código inválido`);
		if (valor > 0 && valor !== numero(anterior)) {
			const [linha] = await consultar(sql, { codigo: valor });
			if (!linha) problemas.push(`${nome} ${valor} não encontrado`);
			else if (linha.ativo === 'N') problemas.push(`${nome} ${valor} está inativo`);
		}
	};
	await conferir(cliente, atual && atual.lig_id_cliente, `SELECT CODIGO, ATIVO ativo FROM ${PUBLICO}.cad_clie WHERE CODIGO = :codigo`, 'Cliente');
	await conferir(centro, atual && atual.id_centrocusto, `SELECT CODIGO, ATIVO ativo FROM ${PRINCIPAL}.centro_custo WHERE CODIGO = :codigo`, 'Centro de custo');
	await conferir(responsavel, atual && atual.lig_id_responsavel, `SELECT CODIGO, ATIVO ativo FROM ${PUBLICO}.cad_vend WHERE CODIGO = :codigo`, 'Responsável');
	if (!responsavel && (await regras()).exigir_responsavel) {
		problemas.push('Informe o responsável pelo projeto (exigido em Parâmetros do sistema > Projetos)');
	}

	const datas = {};
	const implantacao = {};
	for (const campo of ['data_inicio_estimado', 'data_fim_estimado', 'data_inicio_real', 'data_fim_real', ...DATAS_IMPLANTACAO]) {
		const v = body[campo];
		const destino = DATAS_IMPLANTACAO.includes(campo) ? implantacao : datas;
		// VT, survey e projeto: quem não manda o campo (outra tela, versão antiga) mantém o que está gravado
		if (v === undefined && atual && destino === implantacao) { implantacao[campo] = dataValida(atual[campo]); continue; }
		if (v === undefined || v === null || v === '') { destino[campo] = null; continue; }
		if (!dataValida(v) || Number.isNaN(Date.parse(v))) { problemas.push(`${ROTULOS[campo]}: data inválida`); continue; }
		destino[campo] = String(v).slice(0, 10);
	}
	// Base sem o script_projeto_vt_survey.sql: as datas de VT, survey e projeto ainda não podem ser gravadas
	if (Object.values(implantacao).some(Boolean) && !(await filtrosProjeto.temDatasImplantacao())) {
		problemas.push('As datas de visita técnica, survey e projeto ainda não estão disponíveis nesta base; peça ao suporte para atualizar o banco');
	}
	// O fim não pode ser antes do início (só confere quando uma das datas mudou: os registros antigos ficam)
	const mudou = (a, b) => !atual || datas[a] !== dataValida(atual[a]) || datas[b] !== dataValida(atual[b]);
	if (datas.data_inicio_estimado && datas.data_fim_estimado && datas.data_fim_estimado < datas.data_inicio_estimado && mudou('data_inicio_estimado', 'data_fim_estimado')) {
		problemas.push('O fim estimado não pode ser antes do início estimado');
	}
	if (datas.data_inicio_real && datas.data_fim_real && datas.data_fim_real < datas.data_inicio_real && mudou('data_inicio_real', 'data_fim_real')) {
		problemas.push('O fim real não pode ser antes do início real');
	}

	const observacao = String(body.observacao ?? '').replace(/\s+$/, '');
	if (observacao.length > 60000) problemas.push('A observação deve ter até 60.000 caracteres');

	// "Sem vínculo" como o desktop grava (cliente e centro de custo 0, responsável NULL); na alteração mantém o que já está
	const vazio = (anterior, padrao) => (atual && (anterior === null || Number(anterior) === 0) ? anterior : padrao);
	const dados = {
		descricao,
		ativo: body.ativo === 'N' ? 'N' : 'S',
		lig_id_cliente: cliente || 0,
		id_centrocusto: centro || vazio(atual && atual.id_centrocusto, 0),
		lig_id_responsavel: responsavel || vazio(atual && atual.lig_id_responsavel, null),
		...datas,
	};
	if (!atual || observacao !== (atual.observacao || '').replace(/\s+$/, '')) dados.obs_descricao = gravarObservacao(observacao);
	const pj = projuris.doCorpo(body, 'numero');
	if (pj.problema) problemas.push(pj.problema);
	return { dados, implantacao, problemas, projuris: pj };
}

/*
 * Datas da implantação (VT, survey e projeto concluído), gravadas à parte do modelo do Sequelize: as colunas vêm do
 * script_projeto_vt_survey.sql e o modelo é usado por várias telas, que não podem falhar nas bases sem o script.
 */
async function lerImplantacao(codigo) {
	const vazio = Object.fromEntries(DATAS_IMPLANTACAO.map((c) => [c, null]));
	if (!(await filtrosProjeto.temDatasImplantacao())) return vazio;
	const [linha] = await consultar(`SELECT DATA_VISITA_TECNICA data_visita_tecnica, DATA_SURVEY data_survey, DATA_PROJETO data_projeto
		FROM ${PUBLICO}.projeto WHERE ID_PROJETO = :codigo`, { codigo });
	return Object.fromEntries(DATAS_IMPLANTACAO.map((c) => [c, linha ? dataValida(String(linha[c] || '')) : null]));
}
async function gravarImplantacao(codigo, implantacao) {
	if (!(await filtrosProjeto.temDatasImplantacao())) return;
	await Projeto.sequelize.query(`UPDATE ${PUBLICO}.projeto SET DATA_VISITA_TECNICA = :data_visita_tecnica, DATA_SURVEY = :data_survey,
		DATA_PROJETO = :data_projeto WHERE ID_PROJETO = :codigo`, { replacements: { ...implantacao, codigo } });
}

module.exports.index = async function (req, res) {
	try {
		const q = req.query;
		// Busca usada pelos modais de outras telas: descrição ou código ("12," = código exato)
		const where = helper.tratarBuscaTextoOuCodigo(q.texto, ['descricao'], [], 'id_projeto');
		if (q.id_projeto !== undefined && q.id_projeto !== '') where.push({ id_projeto: { [Op.like]: `%${q.id_projeto}%` } });
		if (['S', 'N'].includes(q.ativo)) where.push({ ativo: q.ativo });
		if (q.data_inicial) where.push({ data_cadastro: { [Op.gte]: q.data_inicial } });
		if (q.data_final) where.push({ data_cadastro: { [Op.lte]: q.data_final } });
		if (Number(q.cliente_id) > 0) where.push({ lig_id_cliente: Number(q.cliente_id) });

		// Movimento só das empresas liberadas para o usuário (Colaboradores > Liberação de filial)
		const filial = await filiais.condicao(req, 'x.FILIAL');

		// Filtro avançado (JSON, catálogo em ./projeto_filtros.js)
		if (q.avancado) {
			try {
				const compilado = compilar(q.avancado, await filtrosProjeto.camposDisponiveis(filial), { permitido: await filtrosProjeto.permitido(req) });
				if (compilado.sql) where.push({ [Op.and]: Sequelize.literal(sqlComValores(compilado, (v) => Projeto.sequelize.escape(v))) });
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}
		const total = await Projeto.count({ where: { [Op.and]: where } });
		if (q.somente_total === '1') return res.json({ total });

		// Colunas escolhidas na grid que não são atributos do cadastro (devolvidas como col_<chave>)
		const catalogo = await filtrosProjeto.colunasDisponiveis(filial);
		const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, await filtrosProjeto.permitido(req)).filter((c) => catalogo[c].sql) : [];

		// Ordem: JSON [{campo, ordem}] ou objeto (modais antigos); padrão: código decrescente (como antes)
		let order = [['id_projeto', 'DESC']];
		try {
			let pedida = typeof q.ordem === 'string' ? JSON.parse(q.ordem || '[]') : q.ordem;
			if (pedida && !Array.isArray(pedida)) pedida = [pedida];
			pedida = pedida && pedida[0];
			const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
			if (pedida && ORDENACOES[pedida.campo]) {
				order = [[ORDENACOES[pedida.campo], direcao], ['id_projeto', 'DESC']];
			} else if (pedida && extras.includes(pedida.campo)) {
				order = [[Sequelize.literal(`\`col_${pedida.campo}\``), direcao], ['id_projeto', 'DESC']];
			}
		} catch (e) { /* ordem inválida: usa a padrão */ }

		const atributos = [...EXTRAS(filial), ...extras.map((c) => [Sequelize.literal(catalogo[c].sql), `col_${c}`])];
		const condicao = { where: { [Op.and]: where }, order, attributes: { include: atributos } };
		const limit = q.limit === undefined || q.limit === '' ? 100 : parseInt(q.limit, 10);
		if (limit > 0) {
			condicao.limit = limit;
			condicao.offset = Math.max(parseInt(q.offset, 10) || 0, 0);
		}

		res.json({ total, data: await Projeto.findAll(condicao) });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

/** GET /projeto/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosProjeto.catalogo(req, res);

/** GET /projeto/regras — regras do cadastro vindas dos parâmetros do desktop. */
module.exports.regras = async function (req, res) {
	try {
		res.json(await regras());
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

/**
 * GET /projeto/:id — o projeto com os nomes dos vínculos, a observação e onde é usado ("Em uso").
 * Projeto inexistente responde 200 com null, como antes (telas antigas tratam assim).
 */
module.exports.read = async function (req, res) {
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const projeto = codigo ? await carregar(codigo, await filiais.condicao(req, 'x.FILIAL')) : null;
		if (!projeto) return res.json(null);
		res.json({ ...projeto, usos: await emUso(USOS(), { codigo }) });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.create = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, 'cadastrar', 'Novo (1023.02)');
	try {
		const { dados, implantacao, problemas, projuris: pj } = await montarDados(req.body || {});
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });

		dados.data_cadastro = hoje();
		const criado = await Projeto.create(dados);
		await gravarImplantacao(criado.get('id_projeto'), implantacao);
		if (pj.veio && pj.valor !== null) await projuris.gravar(Projeto.sequelize, `${PUBLICO}.projeto`, 'ID_PROJETO', criado.get('id_projeto'), pj.valor);
		const projeto = await carregar(criado.get('id_projeto'));
		await auditoria.registrar(req, { ...LOG, registroId: projeto.id_projeto, acao: 'I', depois: paraLog(projeto), descricao: rotulo(projeto) });
		res.json(projeto);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.update = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar', 'Alterar (1023.03)');
	const id = req.params.id;
	try {
		const codigo = Number(helper.verificarDecodificarPk(id)) || 0;
		const atual = codigo ? await carregar(codigo) : null;
		if (!atual) return res.status(404).json({ message: `Projeto ${id} não encontrado.` });

		const { dados, implantacao, problemas, projuris: pj } = await montarDados(req.body || {}, atual);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });

		// Só os campos da tela: os demais campos do desktop ficam como estão
		await Projeto.unscoped().update(dados, { where: { id_projeto: codigo } });
		await gravarImplantacao(codigo, implantacao);
		if (pj.veio) await projuris.gravar(Projeto.sequelize, `${PUBLICO}.projeto`, 'ID_PROJETO', codigo, pj.valor);
		const projeto = await carregar(codigo);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: paraLog(atual), depois: paraLog(projeto), descricao: rotulo(projeto) });
		res.json(projeto);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.delete = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, 'excluir', 'Excluir (1023.04)');
	const id = req.params.id;
	const codigos = [...new Set(String(id).split(',').map((valor) => Number(helper.verificarDecodificarPk(valor)) || 0).filter((c) => c > 0))];
	try {
		const projetos = [];
		for (const codigo of codigos) {
			const p = await carregar(codigo);
			if (p) projetos.push(p);
		}
		if (!projetos.length) return res.status(404).json({ message: `Projeto(s) ${id} não encontrado(s).` });

		// Tudo ou nada: se algum estiver em uso, nenhum é excluído (o caminho é inativar)
		const bloqueados = [];
		for (const p of projetos) {
			const usos = await emUso(USOS(), { codigo: p.id_projeto });
			if (usos.length) bloqueados.push(`${rotulo(p)}: ${usos.join(', ')}`);
		}
		if (bloqueados.length) {
			return res.status(409).json({ message: `Nenhum projeto foi excluído: projeto em uso não pode ser excluído; desmarque-o ou inative o cadastro. ${bloqueados.join('; ')}`, bloqueados });
		}

		await Projeto.destroy({ where: { id_projeto: { [Op.in]: projetos.map((p) => p.id_projeto) } } });
		for (const p of projetos) await auditoria.registrar(req, { ...LOG, registroId: p.id_projeto, acao: 'E', antes: paraLog(p), descricao: rotulo(p) });
		res.json({ message: `${projetos.length} projeto(s) removido(s).` });
	} catch (erro) {
		const tabela = referenciaBloqueada(erro);
		if (tabela) return res.status(409).json({ message: `O projeto não pode ser excluído porque ainda é usado na tabela ${tabela} do SAX desktop; inative o cadastro.` });
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}
