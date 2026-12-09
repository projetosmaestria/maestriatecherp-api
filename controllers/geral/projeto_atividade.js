const { QueryTypes } = require('sequelize');
const db = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { emUso } = require('../../utils/usos');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const projuris = require('../../utils/projuris_campo');
const { rtfParaTexto } = require('../../utils/rtf_texto');
const filtrosAtividade = require('./projeto_atividade_filtros');

/*
 * Financeiro > Cadastros > Atividades do projeto — publico.projeto_atividades, o mesmo cadastro do desktop
 * (PROJETO/forms_cadastro/u_cadastroprojetoatividades.pas, consulta u_consultaprojetoatividades.pas). A atividade
 * pertence a um projeto (obra) e é usada nas contas a pagar/receber, rateios, pedidos e na integração com o ProJuris
 * (unidade de nível 3).
 *
 * Campos da tela: descrição, projeto, tipo de atividade (projeto_cadatividade), datas estimadas e reais, esforço
 * estimado e real, custo e receita estimados e reais, honorário devedor (%), observação e código no ProJuris.
 * QUANTIDADE e DEB_CRE (sem tela no desktop) ficam como estão. A observação do desktop é RTF: a tela mostra o texto
 * e, só quando o usuário muda a observação, grava o texto simples (o editor do desktop abre texto simples).
 *
 * O GET da listagem e do registro continua livre: é o usado pelos modais de busca de atividade de outras telas
 * (contas a pagar e a receber, fornecedores, grades, fluxo de caixa...), com os mesmos parâmetros de antes
 * (id_projeto, texto, codigo, ordem) e os campos do modelo antigo em cada linha.
 */

// Cadastros > Colaboradores > Configurar Permissões > Financeiro > Cadastros > 1033 - Atividades do projeto
const PERMISSAO_NOVO = '1033.02';
const PERMISSAO_ALTERAR = '1033.03';
const PERMISSAO_EXCLUIR = '1033.04';
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Cadastros &gt; 1033 - Atividades do projeto';

const PUB = () => bancoEmpresa.banco('publico');
const FIN = () => bancoEmpresa.banco('financeiro');
const PRI = () => bancoEmpresa.banco('principal');

const consultar = (sql, replacements = {}) => db.query(sql, { replacements, type: QueryTypes.SELECT });
const executar = (sql, replacements = {}, type = QueryTypes.UPDATE) => db.query(sql, { replacements, type });

// Onde a atividade é usada (sem chave estrangeira: o desktop grava 0/NULL para "sem atividade"). Bloqueia a exclusão (409).
const USOS = () => [
	{ nome: 'conta(s) a pagar', sql: `SELECT COUNT(*) qtd FROM ${FIN()}.ct_pagar WHERE ID_ATIVIDADE = :codigo` },
	{ nome: 'conta(s) a receber', sql: `SELECT COUNT(*) qtd FROM ${FIN()}.ct_receb WHERE ID_ATIVIDADE = :codigo` },
	{ nome: 'lançamento(s) de conta', sql: `SELECT COUNT(*) qtd FROM ${FIN()}.mv_conta WHERE ID_ATIVIDADE = :codigo` },
	{ nome: 'rateio(s) de título', sql: `SELECT COUNT(*) qtd FROM ${FIN()}.ct_rateio WHERE ATIVIDADE_ID = :codigo` },
	{ nome: 'comissão(ões)', sql: `SELECT COUNT(*) qtd FROM ${FIN()}.contas_comis WHERE ATIVIDADE_ID = :codigo` },
	{ nome: 'orçamento(s)/pedido(s)', sql: `SELECT COUNT(*) qtd FROM ${PRI()}.cad_orca WHERE :codigo IN (ID_ATIVIDADE, ATIVIDADE_SERVICO_ID)` },
	{ nome: 'compra(s)', sql: `SELECT COUNT(*) qtd FROM ${PRI()}.cad_comp WHERE ATIVIDADE_ID = :codigo` },
	{ nome: 'transação(ões)', sql: `SELECT COUNT(*) qtd FROM ${PRI()}.transacoes WHERE ATIVIDADE_ID = :codigo` },
	{ nome: 'cenário(s)', sql: `SELECT COUNT(*) qtd FROM ${PRI()}.cenarios WHERE ID_ATIVIDADE = :codigo` },
	{ nome: 'repasse(s) financeiro(s)', sql: `SELECT COUNT(*) qtd FROM ${PRI()}.repasse_financeiro_projetos WHERE ATIVIDADE_ID = :codigo` },
	{ nome: 'apuração(ões) de direitos autorais', sql: `SELECT (SELECT COUNT(*) FROM ${PRI()}.direitosautorais_apurados WHERE ATIVIDADE_ID = :codigo) + (SELECT COUNT(*) FROM ${PRI()}.direitosautorais_comissao WHERE ATIVIDADE_ID = :codigo) qtd` },
	{ nome: 'integração(ões) de correio', sql: `SELECT COUNT(*) qtd FROM ${PRI()}.integracao_cliente_correio_api WHERE ATIVIDADE_ID = :codigo` },
	{ nome: 'integração(ões) Increazy', sql: `SELECT COUNT(*) qtd FROM ${PRI()}.integracao_increazy WHERE ATIVIDADE_CREDITO_ORCAMENTO_ID = :codigo` },
	{ nome: 'fornecedor(es)', sql: `SELECT COUNT(*) qtd FROM ${PUB()}.cad_forn WHERE :codigo IN (ATIVIDADE_ID, ATIVIDADE_SPLIT_ID)` },
	{ nome: 'produto(s)', sql: `SELECT COUNT(*) qtd FROM ${PUB()}.cad_prod WHERE ID_ATIVIDADE = :codigo OR atividade = :codigo` },
	{ nome: 'grade(s)', sql: `SELECT COUNT(*) qtd FROM ${PUB()}.grades WHERE ID_ATIVIDADE = :codigo` },
	{ nome: 'colaborador(es) (comissão)', sql: `SELECT COUNT(*) qtd FROM ${PUB()}.cad_vend WHERE COMISSAO_ATIVIDADE_ID = :codigo` },
];

const ROTULOS = {
	descricao: 'Descrição', projeto: 'Projeto', tipo: 'Tipo de atividade',
	data_inicio_estimado: 'Início estimado', data_fim_estimado: 'Fim estimado', data_inicio_real: 'Início real', data_fim_real: 'Fim real',
	esforco_estimado: 'Esforço estimado', esforco_real: 'Esforço real', custo_estimado: 'Custo estimado', custo_real: 'Custo real',
	receita_estimada: 'Receita estimada', receita_real: 'Receita real', honorario: 'Honorário devedor (%)',
	observacao: 'Observação', projuris_id: projuris.ROTULO,
};
const LOG = { tabela: 'projeto_atividades', entidade: 'Atividade do projeto', rotulos: ROTULOS };
const DATAS = ['data_inicio_estimado', 'data_fim_estimado', 'data_inicio_real', 'data_fim_real'];
const VALORES = { custo_estimado: 'CUSTO_ESTIMADO', custo_real: 'CUSTO_REAL', recebimento_estimado: 'RECEBIMENTO_ESTIMADO', recebimento_real: 'RECEBIMENTO_REAL' };
const ROTULO_VALOR = { custo_estimado: 'Custo estimado', custo_real: 'Custo real', recebimento_estimado: 'Receita estimada', recebimento_real: 'Receita real' };

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao} atividades do projeto.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const dataValida = (v) => (v && /^\d{4}-\d{2}-\d{2}/.test(String(v)) && String(v).slice(0, 10) > '1900-01-01' ? String(v).slice(0, 10) : null);
const inteiro = (v) => (v === null || v === undefined || v === '' ? 0 : Number(v));

/** Número da tela (aceita 1.234,56) → número, null (vazio) ou NaN (inválido). */
function numero(v) {
	if (v === null || v === undefined || String(v).trim() === '') return null;
	if (typeof v === 'number') return v;
	const t = String(v).trim();
	return Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
}

/** Esforço "hh:mm" (até 838 horas, limite do campo de hora do MySQL) → 'hh:mm:00', null (vazio) ou undefined (inválido). */
function esforco(v) {
	const t = String(v ?? '').trim();
	if (!t) return null;
	const m = /^(\d{1,3}):([0-5]\d)(?::[0-5]\d)?$/.exec(t);
	if (!m || Number(m[1]) > 838) return undefined;
	return `${m[1].padStart(2, '0')}:${m[2]}:00`;
}
const esforcoTela = (v) => {
	const m = /^(-?\d+):(\d{2})/.exec(String(v ?? ''));
	return m && !(Number(m[1]) === 0 && m[2] === '00') ? `${m[1].padStart(2, '0')}:${m[2]}` : null;
};

// Colunas devolvidas em cada linha da listagem e no registro (nomes do modelo antigo, para os modais de outras telas)
const SELECT_BASE = () => `
	a.ID_ATIVIDADE id_atividade, a.DESCRICAO descricao, a.LIG_ID_PROJETO lig_id_projeto, a.LIG_ID_CADATIVIDADE lig_id_cadatividade,
	a.DATA_INICIO_ESTIMADO data_inicio_estimado, a.DATA_FIM_ESTIMADO data_fim_estimado, a.DATA_INICIO_REAL data_inicio_real, a.DATA_FIM_REAL data_fim_real,
	a.ESFORCO_ESTIMADO esforco_estimado, a.ESFORCO_REAL esforco_real, a.CUSTO_ESTIMADO custo_estimado, a.CUSTO_REAL custo_real,
	a.RECEBIMENTO_ESTIMADO recebimento_estimado, a.RECEBIMENTO_REAL recebimento_real, a.PERCENTUAL_HONORARIO_DEVEDOR percentual_honorario_devedor,
	a.DATA_CADASTRO data_cadastro,
	${filtrosAtividade.NOME.projeto()} nome_projeto, ${filtrosAtividade.NOME.projetoAtivo()} projeto_ativo, ${filtrosAtividade.NOME.tipo()} nome_tipo,
	${filtrosAtividade.ANDAMENTO} andamento`;

const ORDENACOES = {
	id_atividade: 'a.ID_ATIVIDADE', codigo: 'a.ID_ATIVIDADE', descricao: 'a.DESCRICAO', nome_projeto: 'nome_projeto', nome_tipo: 'nome_tipo',
	data_cadastro: 'a.DATA_CADASTRO', data_inicio_estimado: 'a.DATA_INICIO_ESTIMADO', data_fim_estimado: 'a.DATA_FIM_ESTIMADO',
	data_inicio_real: 'a.DATA_INICIO_REAL', data_fim_real: 'a.DATA_FIM_REAL', esforco_estimado: 'a.ESFORCO_ESTIMADO', esforco_real: 'a.ESFORCO_REAL',
	custo_estimado: 'a.CUSTO_ESTIMADO', custo_real: 'a.CUSTO_REAL', recebimento_estimado: 'a.RECEBIMENTO_ESTIMADO', recebimento_real: 'a.RECEBIMENTO_REAL',
	percentual_honorario_devedor: 'a.PERCENTUAL_HONORARIO_DEVEDOR', qtd_lancamentos: 'qtd_lancamentos', andamento: 'andamento',
};

/** Ordem pedida: JSON [{campo, ordem}] ou objeto (modais antigos); padrão: código decrescente. */
function ordemPedida(ordem, extras) {
	try {
		let pedida = typeof ordem === 'string' ? JSON.parse(ordem || '[]') : ordem;
		if (pedida && !Array.isArray(pedida)) pedida = [pedida];
		pedida = pedida && pedida[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, a.ID_ATIVIDADE DESC`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, a.ID_ATIVIDADE DESC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return 'a.ID_ATIVIDADE DESC';
}

/**
 * Condições da listagem (sem o filtro avançado). Busca: cada palavra na descrição da atividade, na do projeto ou no
 * código; termine com vírgula, ponto ou asterisco para o código exato (ex.: 12,).
 */
function condicoes(q) {
	const where = [];
	const repl = {};
	const texto = String(q.texto ?? '').trim();
	if (/^\d+[,.*]$/.test(texto)) {
		where.push('a.ID_ATIVIDADE = :codigo_exato');
		repl.codigo_exato = Number(texto.slice(0, -1));
	} else if (texto) {
		texto.split(/\s+/).slice(0, 8).forEach((palavra, i) => {
			where.push(`(a.DESCRICAO LIKE :t${i} OR ${filtrosAtividade.NOME.projeto()} LIKE :t${i} OR CAST(a.ID_ATIVIDADE AS CHAR) LIKE :t${i})`);
			repl[`t${i}`] = `%${palavra.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		});
	}
	if (q.codigo !== undefined && q.codigo !== '') {
		where.push('CAST(a.ID_ATIVIDADE AS CHAR) LIKE :codigo');
		repl.codigo = `%${String(q.codigo).replace(/[\\%_]/g, (c) => '\\' + c)}%`;
	}
	const projeto = q.id_projeto !== undefined && q.id_projeto !== '' ? q.id_projeto : q.projeto_id;
	if (projeto !== undefined && projeto !== '') {
		where.push('a.LIG_ID_PROJETO = :projeto');
		repl.projeto = inteiro(projeto) || -1;
	}
	if (['N', 'A', 'C'].includes(q.andamento)) {
		where.push(`${filtrosAtividade.ANDAMENTO} = :andamento`);
		repl.andamento = q.andamento;
	}
	return { where, repl };
}

/** Atividade com os nomes dos vínculos, a observação em texto e o código no ProJuris, para a tela e o log. */
async function carregar(codigo, filial = '') {
	const [linha] = await consultar(`SELECT ${SELECT_BASE()}, a.OBS_GERAL obs_geral, ${filtrosAtividade.LANCAMENTOS(filial)} qtd_lancamentos
		FROM ${PUB()}.projeto_atividades a WHERE a.ID_ATIVIDADE = :codigo`, { codigo });
	if (!linha) return null;
	const { obs_geral: obs, ...r } = linha;
	return {
		...r,
		observacao: rtfParaTexto(obs).replace(/\r\n?/g, '\n'),
		projuris_id: await projuris.ler(db, `${PUB()}.projeto_atividades`, 'ID_ATIVIDADE', codigo),
	};
}

const rotulo = (a) => `${a.id_atividade} - ${String(a.descricao || '').trim()}`;
const dataBr = (v) => { const d = dataValida(v); return d ? d.split('-').reverse().join('/') : null; };
const vinculo = (codigo, nome) => (Number(codigo) > 0 ? `${codigo} - ${nome || '(não encontrado)'}` : '');
const valorLog = (v) => (v === null || v === undefined || v === '' ? null : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const paraLog = (a) => ({
	descricao: a.descricao,
	projeto: vinculo(a.lig_id_projeto, a.nome_projeto),
	tipo: vinculo(a.lig_id_cadatividade, a.nome_tipo),
	data_inicio_estimado: dataBr(a.data_inicio_estimado),
	data_fim_estimado: dataBr(a.data_fim_estimado),
	data_inicio_real: dataBr(a.data_inicio_real),
	data_fim_real: dataBr(a.data_fim_real),
	esforco_estimado: esforcoTela(a.esforco_estimado),
	esforco_real: esforcoTela(a.esforco_real),
	custo_estimado: valorLog(a.custo_estimado),
	custo_real: valorLog(a.custo_real),
	receita_estimada: valorLog(a.recebimento_estimado),
	receita_real: valorLog(a.recebimento_real),
	honorario: valorLog(a.percentual_honorario_devedor),
	observacao: a.observacao || '',
	projuris_id: a.projuris_id,
});

/**
 * Confere e monta os dados gravados pela tela (422 com a lista). atual: atividade salva (alteração), para só conferir
 * o que mudou (registros antigos do desktop com projeto inativo, datas invertidas ou nomes repetidos continuam).
 */
async function montarDados(body, atual = null) {
	const problemas = [];
	const descricao = String(body.descricao ?? '').trim();
	const projeto = inteiro(body.projeto_id ?? body.lig_id_projeto);
	const tipo = inteiro(body.tipo_id ?? body.lig_id_cadatividade);

	if (!descricao) problemas.push('Informe a descrição');
	else if (descricao.length > 100) problemas.push('A descrição deve ter até 100 caracteres');

	// Projeto obrigatório, como no desktop (u_cadastroprojetoatividades.pas, btnGravarClick)
	const projetoMudou = !atual || projeto !== Number(atual.lig_id_projeto);
	if (!Number.isInteger(projeto) || projeto <= 0) problemas.push('Escolha o projeto da atividade');
	else if (projetoMudou) {
		const [p] = await consultar(`SELECT ID_PROJETO, ATIVO ativo FROM ${PUB()}.projeto WHERE ID_PROJETO = :codigo`, { codigo: projeto });
		if (!p) problemas.push(`Projeto ${projeto} não encontrado`);
		else if (p.ativo === 'N') problemas.push(`Projeto ${projeto} está inativo`);
	}

	if (!Number.isInteger(tipo) || tipo < 0) problemas.push('Tipo de atividade: código inválido');
	else if (tipo > 0 && (!atual || tipo !== Number(atual.lig_id_cadatividade))) {
		const [t] = await consultar(`SELECT ID_CADATIVIDADE FROM ${PUB()}.projeto_cadatividade WHERE ID_CADATIVIDADE = :codigo`, { codigo: tipo });
		if (!t) problemas.push(`Tipo de atividade ${tipo} não encontrado`);
	}

	// Mesma descrição no mesmo projeto (sem diferenciar maiúsculas de minúsculas)
	if (descricao && descricao.length <= 100 && projeto > 0
		&& (!atual || projetoMudou || descricao.toUpperCase() !== String(atual.descricao || '').trim().toUpperCase())) {
		const [repetida] = await consultar(`SELECT ID_ATIVIDADE id FROM ${PUB()}.projeto_atividades
			WHERE LIG_ID_PROJETO = :projeto AND UPPER(TRIM(DESCRICAO)) = :descricao AND ID_ATIVIDADE <> :id LIMIT 1`,
		{ projeto, descricao: descricao.toUpperCase(), id: atual ? atual.id_atividade : 0 });
		if (repetida) problemas.push(`O projeto já tem uma atividade com esta descrição (código ${repetida.id})`);
	}

	const datas = {};
	for (const campo of DATAS) {
		const v = body[campo];
		if (v === undefined || v === null || v === '') { datas[campo] = null; continue; }
		if (!dataValida(v) || Number.isNaN(Date.parse(String(v).slice(0, 10)))) { problemas.push(`${ROTULOS[campo]}: data inválida`); continue; }
		datas[campo] = String(v).slice(0, 10);
	}
	const mudou = (a, b) => !atual || datas[a] !== dataValida(atual[a]) || datas[b] !== dataValida(atual[b]);
	if (datas.data_inicio_estimado && datas.data_fim_estimado && datas.data_fim_estimado < datas.data_inicio_estimado && mudou('data_inicio_estimado', 'data_fim_estimado')) {
		problemas.push('O fim estimado não pode ser antes do início estimado');
	}
	if (datas.data_inicio_real && datas.data_fim_real && datas.data_fim_real < datas.data_inicio_real && mudou('data_inicio_real', 'data_fim_real')) {
		problemas.push('O fim real não pode ser antes do início real');
	}

	const esforcos = {};
	for (const [campo, rot] of [['esforco_estimado', 'Esforço estimado'], ['esforco_real', 'Esforço real']]) {
		const e = esforco(body[campo]);
		if (e === undefined) problemas.push(`${rot}: informe horas e minutos (hh:mm), até 838 horas`);
		esforcos[campo] = e ?? null;
	}

	const valores = {};
	for (const campo of Object.keys(VALORES)) {
		const n = numero(body[campo]);
		if (n !== null && (!Number.isFinite(n) || Math.abs(n) >= 1e12)) problemas.push(`${ROTULO_VALOR[campo]}: valor inválido`);
		else if (n !== null && n < 0) problemas.push(`${ROTULO_VALOR[campo]}: o valor não pode ser negativo`);
		valores[campo] = n === null || !Number.isFinite(n) ? null : Math.round(n * 100) / 100;
	}

	// Honorário: o desktop recusa 1000 ou mais (btnGravarClick); a coluna é decimal(5,2)
	const honorario = numero(body.percentual_honorario_devedor);
	if (honorario !== null && (!Number.isFinite(honorario) || honorario < 0 || honorario >= 1000)) {
		problemas.push('Honorário devedor: informe um percentual de 0 a 999,99');
	}

	const observacao = String(body.observacao ?? '').replace(/\s+$/, '');
	if (observacao.length > 60000) problemas.push('A observação deve ter até 60.000 caracteres');

	const pj = projuris.doCorpo(body, 'numero');
	if (pj.problema) problemas.push(pj.problema);
	else if (pj.veio && pj.valor !== null && (!atual || String(pj.valor) !== String(atual.projuris_id || ''))) {
		// O ProJuris liga uma unidade a uma só atividade (a sincronização usa a primeira que achar)
		const [outra] = await consultar(`SELECT ID_ATIVIDADE id FROM ${PUB()}.projeto_atividades WHERE PROJURIS_ID = :v AND ID_ATIVIDADE <> :id LIMIT 1`,
			{ v: pj.valor, id: atual ? atual.id_atividade : 0 }).catch(() => []);
		if (outra) problemas.push(`${projuris.ROTULO}: a unidade ${pj.valor} já está ligada à atividade ${outra.id}`);
	}

	const dados = {
		DESCRICAO: descricao,
		LIG_ID_PROJETO: projeto,
		LIG_ID_CADATIVIDADE: tipo || 0,
		DATA_INICIO_ESTIMADO: datas.data_inicio_estimado,
		DATA_FIM_ESTIMADO: datas.data_fim_estimado,
		DATA_INICIO_REAL: datas.data_inicio_real,
		DATA_FIM_REAL: datas.data_fim_real,
		ESFORCO_ESTIMADO: esforcos.esforco_estimado,
		ESFORCO_REAL: esforcos.esforco_real,
		...Object.fromEntries(Object.entries(VALORES).map(([campo, coluna]) => [coluna, valores[campo]])),
		PERCENTUAL_HONORARIO_DEVEDOR: honorario === null || !Number.isFinite(honorario) ? null : Math.round(honorario * 100) / 100,
	};
	// A observação só é regravada quando muda (a do desktop é RTF: sem mudança, a formatação fica)
	if (!atual || observacao !== String(atual.observacao || '').replace(/\s+$/, '')) dados.OBS_GERAL = observacao ? observacao.replace(/\r?\n/g, '\r\n') : null;
	return { dados, problemas, projuris: pj };
}

module.exports.index = async function (req, res) {
	try {
		const q = req.query;
		const { where, repl } = condicoes(q);
		// Atividades dos modelos de projeto ficam fora da listagem e das buscas, salvo quando o projeto é pedido
		const projetoPedido = [q.id_projeto, q.projeto_id].some((v) => v !== undefined && v !== '');
		const semModelos = projetoPedido ? null : await require('./projeto_filtros').semModelosEm('a.LIG_ID_PROJETO');
		if (semModelos) where.push(semModelos);
		// Movimento só das empresas liberadas para o usuário (Colaboradores > Liberação de filial)
		const filial = await filiais.condicao(req, 'x.FILIAL');
		const permitido = await filtrosAtividade.permitido(req);

		// Filtro avançado (JSON, catálogo em ./projeto_atividade_filtros.js)
		if (q.avancado) {
			try {
				const compilado = compilar(q.avancado, filtrosAtividade.campos(filial), { permitido });
				if (compilado.sql) { where.push(compilado.sql); Object.assign(repl, compilado.repl); }
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}
		const condicao = where.length ? `WHERE ${where.join(' AND ')}` : '';
		const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${PUB()}.projeto_atividades a ${condicao}`, repl);
		if (q.somente_total === '1') return res.json({ total: Number(total) });

		// Colunas escolhidas na grid que não estão na listagem base (devolvidas como col_<chave>)
		const catalogo = filtrosAtividade.colunas(filial);
		const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, permitido).filter((c) => catalogo[c].sql) : [];

		const limit = q.limit === undefined || q.limit === '' || Number.isNaN(parseInt(q.limit, 10)) ? 100 : parseInt(q.limit, 10);
		const pagina = limit > 0 ? ` LIMIT ${limit} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
		const data = await consultar(`SELECT ${SELECT_BASE()}, ${filtrosAtividade.LANCAMENTOS(filial)} qtd_lancamentos${colunasGrid.selectExtra(catalogo, extras)}
			FROM ${PUB()}.projeto_atividades a ${condicao} ORDER BY ${ordemPedida(q.ordem, extras)}${pagina}`, repl);
		res.json({ total: Number(total), data });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

/** GET /projeto_atividade/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosAtividade.catalogo(req, res);

/** GET /projeto_atividade/tipos — tipos de atividade (projeto_cadatividade do desktop), para a busca da tela. */
module.exports.tipos = async function (req, res) {
	try {
		const q = req.query;
		const texto = String(q.texto ?? '').trim();
		const repl = { texto: `%${texto.replace(/[\\%_]/g, (c) => '\\' + c)}%` };
		const condicao = texto ? 'WHERE (DESCRICAO LIKE :texto OR CAST(ID_CADATIVIDADE AS CHAR) LIKE :texto)' : '';
		const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${PUB()}.projeto_cadatividade ${condicao}`, repl);
		const limit = Math.min(Math.max(parseInt(q.limit, 10) || 30, 1), 200);
		const data = await consultar(`SELECT ID_CADATIVIDADE codigo, TRIM(DESCRICAO) descricao FROM ${PUB()}.projeto_cadatividade ${condicao}
			ORDER BY DESCRICAO LIMIT ${limit} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, repl);
		res.json({ total: Number(total), data });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

/**
 * GET /projeto_atividade/:id — a atividade com os nomes dos vínculos, a observação em texto, o código no ProJuris e
 * onde é usada ("Em uso"). Inexistente responde 200 com null, como antes (os modais de outras telas tratam assim).
 */
module.exports.read = async function (req, res) {
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const atividade = codigo ? await carregar(codigo, await filiais.condicao(req, 'x.FILIAL')) : null;
		if (!atividade) return res.json(null);
		res.json({ ...atividade, usos: await emUso(USOS(), { codigo }) });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.create = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, 'cadastrar', 'Novo (1033.02)');
	try {
		const { dados, problemas, projuris: pj } = await montarDados(req.body || {});
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });

		dados.DATA_CADASTRO = hoje();
		const colunas = Object.keys(dados);
		const [id] = await executar(`INSERT INTO ${PUB()}.projeto_atividades (${colunas.join(', ')}) VALUES (${colunas.map((c) => `:${c}`).join(', ')})`, dados, QueryTypes.INSERT);
		if (pj.veio && pj.valor !== null) await projuris.gravar(db, `${PUB()}.projeto_atividades`, 'ID_ATIVIDADE', id, pj.valor);
		const atividade = await carregar(id);
		await auditoria.registrar(req, { ...LOG, registroId: id, acao: 'I', depois: paraLog(atividade), descricao: rotulo(atividade) });
		res.json(atividade);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.update = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar', 'Alterar (1033.03)');
	const id = req.params.id;
	try {
		const codigo = Number(helper.verificarDecodificarPk(id)) || 0;
		const atual = codigo ? await carregar(codigo) : null;
		if (!atual) return res.status(404).json({ message: `Atividade ${id} não encontrada.` });

		const { dados, problemas, projuris: pj } = await montarDados(req.body || {}, atual);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });

		// Só os campos da tela: QUANTIDADE e DEB_CRE (sem tela no desktop) ficam como estão
		await executar(`UPDATE ${PUB()}.projeto_atividades SET ${Object.keys(dados).map((c) => `${c} = :${c}`).join(', ')} WHERE ID_ATIVIDADE = :codigo`, { ...dados, codigo });
		if (pj.veio) await projuris.gravar(db, `${PUB()}.projeto_atividades`, 'ID_ATIVIDADE', codigo, pj.valor);
		const atividade = await carregar(codigo);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: paraLog(atual), depois: paraLog(atividade), descricao: rotulo(atividade) });
		res.json(atividade);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports.delete = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, 'excluir', 'Excluir (1033.04)');
	const id = req.params.id;
	const codigos = [...new Set(String(id).split(',').map((valor) => Number(helper.verificarDecodificarPk(valor)) || 0).filter((c) => c > 0))];
	try {
		const atividades = [];
		for (const codigo of codigos) {
			const a = await carregar(codigo);
			if (a) atividades.push(a);
		}
		if (!atividades.length) return res.status(404).json({ message: `Atividade(s) ${id} não encontrada(s).` });

		// Tudo ou nada: se alguma estiver em uso, nenhuma é excluída
		const bloqueados = [];
		for (const a of atividades) {
			const usos = await emUso(USOS(), { codigo: a.id_atividade });
			if (usos.length) bloqueados.push(`${rotulo(a)}: ${usos.join(', ')}`);
		}
		if (bloqueados.length) {
			return res.status(409).json({ message: `Nenhuma atividade foi excluída: atividade em uso não pode ser excluída; desmarque-a e exclua as demais. ${bloqueados.join('; ')}`, bloqueados });
		}

		await executar(`DELETE FROM ${PUB()}.projeto_atividades WHERE ID_ATIVIDADE IN (:codigos)`, { codigos: atividades.map((a) => a.id_atividade) }, QueryTypes.DELETE);
		for (const a of atividades) await auditoria.registrar(req, { ...LOG, registroId: a.id_atividade, acao: 'E', antes: paraLog(a), descricao: rotulo(a) });
		res.json({ message: `${atividades.length} atividade(s) removida(s).` });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}

module.exports._interno = { montarDados, condicoes, ordemPedida, esforco, numero, USOS };
