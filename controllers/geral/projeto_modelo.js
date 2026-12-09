const { QueryTypes } = require('sequelize');
const db = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filtrosProjeto = require('./projeto_filtros');

/*
 * Modelos de projeto (gestão de projetos, etapa 5; decisões 13 a 17 em docs/projetos/gestao_projetos_decisoes.md).
 *
 * Um modelo é um projeto com MODELO = 'S' (script_projetos_modelos.sql): fica fora das listagens e buscas normais e
 * serve de base para "Novo projeto a partir do modelo". As datas do modelo valem pela distância até o início dele.
 *
 *  - POST /projeto/:id/salvar_modelo (1023.06): copia o projeto num modelo novo, com as mesmas datas.
 *  - POST /projeto/:id/novo_do_modelo (1023.02; o código precisa ser de um modelo): copia o modelo num projeto novo,
 *    com nome, cliente, data de início, responsável e a troca das pessoas { de: para } (sem troca = a mesma pessoa).
 *  - GET /projeto/:id/pessoas_modelo (1023.01): pessoas que aparecem no modelo, para a tela de troca.
 *
 * O que a cópia leva: dados do projeto (status, centro de custo, grupos, esforço estimado e os textos), interessados do
 * projeto, atividades (descrição, tipo, prazos e esforço estimado; sem custo nem receita), tarefas, subtarefas e marcos
 * com a hierarquia e a ordem, dependências (tipo e defasagem), horas previstas, responsável, auxiliares (com as horas
 * alocadas), interessados, prioridade e descrição. Prazos = início novo + (data na origem − início da origem), em dias
 * corridos. Não leva: valores financeiros, cliente e cidades vinculados, comentários, arquivos, horas apontadas, linha
 * de base, datas reais nem as tarefas canceladas (e as subtarefas delas); todas as tarefas começam "A fazer" com 0%.
 * Tudo numa transação.
 */

const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}, transaction) => db.query(sql, { replacements, transaction, type: QueryTypes.SELECT });
const inserir = (sql, replacements = {}, transaction) => db.query(sql, { replacements, transaction, type: QueryTypes.INSERT });

// Carregados na hora (projeto.js e projeto_tarefa.js também carregam este arquivo indiretamente pelas rotas)
const cadastro = () => require('./projeto');
const tarefas = () => require('./projeto_tarefa')._interno;
const portal = require('../../utils/projeto_portal');

const inteiro = (v) => (v === null || v === undefined || v === '' ? 0 : Number(v));
const dataValida = (v) => (v && /^\d{4}-\d{2}-\d{2}$/.test(String(v)) && String(v) > '1900-01-01' && !Number.isNaN(Date.parse(v)) ? String(v) : null);
const agora = () => new Date().toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).replace('T', ' ');
const nomePessoa = (r) => String((r && (r.nome || r.apelido)) || '').trim();

function erro422(res, problemas) {
	return res.status(422).json({ message: problemas.join('; '), erros: problemas });
}

/** Projeto de origem (com a marca de modelo) ou null. */
async function origem(codigo, transaction) {
	const [p] = await consultar(`SELECT ID_PROJETO id, TRIM(DESCRICAO) descricao, MODELO modelo, LIG_ID_RESPONSAVEL responsavel_id,
			IF(DATA_INICIO_ESTIMADO > '1900-01-01', DATE_FORMAT(DATA_INICIO_ESTIMADO, '%Y-%m-%d'), NULL) inicio
		FROM ${PUB()}.projeto WHERE ID_PROJETO = :codigo`, { codigo }, transaction);
	return p || null;
}

/**
 * Data de referência da origem: o início estimado do projeto; sem ele, o primeiro início (ou prazo) das tarefas e
 * atividades. null = a origem não tem datas (nada a deslocar).
 */
async function referencia(o, transaction) {
	if (o.inicio) return o.inicio;
	const [r] = await consultar(`SELECT DATE_FORMAT(MIN(d), '%Y-%m-%d') d FROM (
			SELECT COALESCE(t.INICIO_PREVISTO, t.FIM_PREVISTO) d FROM ${PUB()}.projeto_tarefa t WHERE t.PROJETO_ID = :p AND t.SITUACAO <> 'X'
			UNION ALL SELECT COALESCE(a.DATA_INICIO_ESTIMADO, a.DATA_FIM_ESTIMADO) FROM ${PUB()}.projeto_atividades a WHERE a.LIG_ID_PROJETO = :p
		) x WHERE d > '1900-01-01'`, { p: o.id }, transaction);
	return r && r.d ? r.d : null;
}

/** Tarefas copiadas: todas menos as canceladas e as subtarefas delas, mães antes das filhas. */
async function tarefasDaOrigem(projeto, transaction) {
	const linhas = await consultar(`SELECT ID id, PAI_ID pai_id, ATIVIDADE_ID atividade_id, SITUACAO situacao, RESPONSAVEL_ID responsavel_id
		FROM ${PUB()}.projeto_tarefa WHERE PROJETO_ID = :projeto ORDER BY ID`, { projeto }, transaction);
	const porId = new Map(linhas.map((t) => [Number(t.id), t]));
	const fora = (t) => {
		for (let x = t, n = 0; x && n < 10; x = porId.get(Number(x.pai_id)), n++) if (x.situacao === 'X') return true;
		return false;
	};
	const nivel = (t) => { let n = 0; for (let x = t; x && x.pai_id && n < 10; x = porId.get(Number(x.pai_id))) n++; return n; };
	return linhas.filter((t) => !fora(t)).sort((a, b) => nivel(a) - nivel(b) || a.id - b.id);
}

/** Pessoas do modelo: responsável e interessados do projeto; responsável, auxiliares e interessados das tarefas. */
async function pessoasDoModelo(projeto, transaction) {
	const copiadas = await tarefasDaOrigem(projeto, transaction);
	const ids = copiadas.map((t) => Number(t.id));
	const [p] = await consultar(`SELECT LIG_ID_RESPONSAVEL r FROM ${PUB()}.projeto WHERE ID_PROJETO = :projeto`, { projeto }, transaction);
	const interessados = await consultar(`SELECT DISTINCT LIG_ID_COLABORADOR c FROM ${PUB()}.projeto_interessado WHERE LIG_ID_PROJETO = :projeto`, { projeto }, transaction);
	const pessoasTarefa = ids.length ? await consultar(`SELECT TAREFA_ID t, COLABORADOR_ID c, PAPEL papel FROM ${PUB()}.projeto_tarefa_pessoa WHERE TAREFA_ID IN (:ids)`, { ids }, transaction) : [];

	const mapa = new Map();
	const de = (codigo) => {
		const c = Number(codigo) || 0;
		if (c <= 0) return null;
		if (!mapa.has(c)) mapa.set(c, { codigo: c, responsavel_projeto: false, interessado_projeto: false, responsavel_tarefas: 0, auxiliar_tarefas: 0, interessado_tarefas: 0 });
		return mapa.get(c);
	};
	if (p && de(p.r)) de(p.r).responsavel_projeto = true;
	for (const i of interessados) if (de(i.c)) de(i.c).interessado_projeto = true;
	for (const t of copiadas) if (de(t.responsavel_id)) de(t.responsavel_id).responsavel_tarefas++;
	for (const x of pessoasTarefa) if (de(x.c)) de(x.c)[x.papel === 'A' ? 'auxiliar_tarefas' : 'interessado_tarefas']++;
	if (!mapa.size) return [];

	const nomes = await consultar(`SELECT CODIGO codigo, COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)) nome, IF(ATIVO = 'N', 'N', 'S') ativo
		FROM ${PUB()}.cad_vend WHERE CODIGO IN (:codigos)`, { codigos: [...mapa.keys()] }, transaction);
	const porCodigo = new Map(nomes.map((n) => [Number(n.codigo), n]));
	return [...mapa.values()].map((x) => {
		const n = porCodigo.get(x.codigo);
		const papeis = [];
		if (x.responsavel_projeto) papeis.push('Responsável do projeto');
		if (x.interessado_projeto) papeis.push('Interessado do projeto');
		if (x.responsavel_tarefas) papeis.push(`Responsável de ${x.responsavel_tarefas} tarefa(s)`);
		if (x.auxiliar_tarefas) papeis.push(`Auxiliar em ${x.auxiliar_tarefas} tarefa(s)`);
		if (x.interessado_tarefas) papeis.push(`Interessado em ${x.interessado_tarefas} tarefa(s)`);
		return { ...x, nome: nomePessoa(n) || `Colaborador ${x.codigo}`, ativo: n ? n.ativo : 'N', existe: n ? 'S' : 'N', papeis };
	}).sort((a, b) => Number(b.responsavel_projeto) - Number(a.responsavel_projeto) || a.nome.localeCompare(b.nome, 'pt-BR'));
}

/**
 * Copia o projeto `o` num projeto novo (na transação). opcoes: descricao, modelo ('S'|'N'), clienteId (null = 0),
 * responsavelId (undefined = o da origem trocado pelo mapa), inicio (null = mesmas datas), troca (Map de → para),
 * modeloOrigemId, usuario. Devolve { id, atividades, tarefas, dependencias, pessoas, interessados, deslocamento }.
 */
async function copiar(req, o, opcoes, transaction) {
	const troca = opcoes.troca || new Map();
	const pessoa = (c) => { const n = Number(c) || 0; return n > 0 ? (troca.get(n) || n) : null; };
	const base = await referencia(o, transaction);
	const deslocamento = opcoes.inicio && base ? Math.round((Date.parse(opcoes.inicio) - Date.parse(base)) / 86400000) : 0;
	const d = (coluna) => `IF(${coluna} > '1900-01-01', DATE_ADD(${coluna}, INTERVAL :deslocamento DAY), NULL)`;
	const responsavel = opcoes.responsavelId === undefined ? pessoa(o.responsavel_id) : (opcoes.responsavelId || null);

	// Projeto: sem valores financeiros, cliente/cidades vinculados, datas reais nem implantação
	const [id] = await inserir(`INSERT INTO ${PUB()}.projeto (DESCRICAO, LIG_ID_CLIENTE, DATA_INICIO_ESTIMADO, DATA_FIM_ESTIMADO, DATA_CADASTRO, ATIVO,
			ESFOR_ESTIMADO, LIG_ID_STATUS, OBS_DESCRICAO, PREMISSA, JUSTIFICATIVA, RESTRICOES, LIG_ID_RESPONSAVEL, LIG_ID_GRUPO_CLIENTE,
			LIG_ID_GRUPO_PRODUTO, QTDE_CLIENTE_ESTIMADO, FATURAMENTO_ESTIMADO, LIG_ID_SIMULADOR, DATA_APROVACAO, ID_CENTROCUSTO, MODELO, MODELO_ORIGEM_ID)
		SELECT :descricao, :cliente, COALESCE(${d('o.DATA_INICIO_ESTIMADO')}, :inicio), ${d('o.DATA_FIM_ESTIMADO')}, :hoje, 'S',
			o.ESFOR_ESTIMADO, o.LIG_ID_STATUS, o.OBS_DESCRICAO, o.PREMISSA, o.JUSTIFICATIVA, o.RESTRICOES, :responsavel, o.LIG_ID_GRUPO_CLIENTE,
			o.LIG_ID_GRUPO_PRODUTO, 0, 0, 0, '0000-00-00', o.ID_CENTROCUSTO, :modelo, :modelo_origem
		FROM ${PUB()}.projeto o WHERE o.ID_PROJETO = :origem`, {
		descricao: opcoes.descricao, cliente: opcoes.clienteId || 0, inicio: opcoes.inicio || null, hoje: agora().slice(0, 10),
		responsavel, modelo: opcoes.modelo, modelo_origem: opcoes.modeloOrigemId || null, origem: o.id, deslocamento,
	}, transaction);

	// Interessados do projeto (trocados; sem repetir)
	const interessados = [...new Set((await consultar(`SELECT DISTINCT LIG_ID_COLABORADOR c FROM ${PUB()}.projeto_interessado WHERE LIG_ID_PROJETO = :p`, { p: o.id }, transaction))
		.map((i) => pessoa(i.c)).filter(Boolean))];
	for (const c of interessados) {
		await inserir(`INSERT INTO ${PUB()}.projeto_interessado (LIG_ID_PROJETO, LIG_ID_COLABORADOR) VALUES (:id, :c)`, { id, c }, transaction);
	}

	// Atividades (fases): descrição, tipo, quantidade, débito/crédito, prazos e esforço estimado; sem custo nem receita
	const atividades = new Map();
	const listaAtividades = await consultar(`SELECT ID_ATIVIDADE id FROM ${PUB()}.projeto_atividades WHERE LIG_ID_PROJETO = :p ORDER BY ID_ATIVIDADE`, { p: o.id }, transaction);
	for (const a of listaAtividades) {
		const [nova] = await inserir(`INSERT INTO ${PUB()}.projeto_atividades (DESCRICAO, LIG_ID_PROJETO, DATA_INICIO_ESTIMADO, DATA_FIM_ESTIMADO,
				ESFORCO_ESTIMADO, DATA_CADASTRO, OBS_GERAL, LIG_ID_CADATIVIDADE, QUANTIDADE, DEB_CRE)
			SELECT a.DESCRICAO, :id, ${d('a.DATA_INICIO_ESTIMADO')}, ${d('a.DATA_FIM_ESTIMADO')}, a.ESFORCO_ESTIMADO, :hoje, a.OBS_GERAL,
				a.LIG_ID_CADATIVIDADE, a.QUANTIDADE, a.DEB_CRE
			FROM ${PUB()}.projeto_atividades a WHERE a.ID_ATIVIDADE = :atividade`, { id, hoje: agora().slice(0, 10), atividade: a.id, deslocamento }, transaction);
		atividades.set(Number(a.id), nova);
	}

	// Tarefas, subtarefas e marcos (mães antes das filhas): "A fazer", 0%, sem datas reais
	const novas = new Map();
	const responsaveis = new Map();
	const usuario = Number(req.userId) || 0;
	// Portal do cliente (etapa 7a): "Pede aprovação do cliente" também vem do modelo (sem a resposta do cliente)
	const comPortal = await portal.disponivel();
	for (const t of await tarefasDaOrigem(o.id, transaction)) {
		const resp = pessoa(t.responsavel_id);
		const [nova] = await inserir(`INSERT INTO ${PUB()}.projeto_tarefa (PROJETO_ID, ATIVIDADE_ID, PAI_ID, TIPO, TITULO, DESCRICAO, RESPONSAVEL_ID,
				PRIORIDADE, SITUACAO, ORDEM, INICIO_PREVISTO, FIM_PREVISTO, HORAS_PREVISTAS, PERCENTUAL, VISIVEL_CLIENTE${comPortal ? ', PEDE_APROVACAO' : ''}, USUARIO_ID, DATA_CADASTRO, VERSAO)
			SELECT :id, :atividade, :pai, t.TIPO, t.TITULO, t.DESCRICAO, :responsavel, t.PRIORIDADE, 'A', t.ORDEM,
				${d('t.INICIO_PREVISTO')}, ${d('t.FIM_PREVISTO')}, t.HORAS_PREVISTAS, 0, t.VISIVEL_CLIENTE${comPortal ? ", IFNULL(t.PEDE_APROVACAO, 'N')" : ''}, :usuario, :agora, 1
			FROM ${PUB()}.projeto_tarefa t WHERE t.ID = :tarefa`, {
			id, atividade: t.atividade_id ? (atividades.get(Number(t.atividade_id)) || null) : null,
			pai: t.pai_id ? novas.get(Number(t.pai_id)) : null, responsavel: resp, usuario, agora: agora(), tarefa: t.id, deslocamento,
		}, transaction);
		novas.set(Number(t.id), nova);
		responsaveis.set(nova, resp);
	}

	// Auxiliares (com as horas) e interessados das tarefas, trocados: o responsável não fica também auxiliar ou
	// interessado, e quem é auxiliar não fica também interessado (as mesmas regras da tela de tarefas)
	let pessoas = 0;
	const origens = [...novas.keys()];
	if (origens.length) {
		const lista = await consultar(`SELECT TAREFA_ID t, COLABORADOR_ID c, PAPEL papel, HORAS_ALOCADAS horas FROM ${PUB()}.projeto_tarefa_pessoa
			WHERE TAREFA_ID IN (:ids) ORDER BY PAPEL = 'I', ID`, { ids: origens }, transaction);
		const vistos = new Set();
		for (const x of lista) {
			const tarefa = novas.get(Number(x.t));
			const c = pessoa(x.c);
			if (!c || c === responsaveis.get(tarefa) || vistos.has(`${tarefa}-${c}`)) continue;
			vistos.add(`${tarefa}-${c}`);
			await inserir(`INSERT INTO ${PUB()}.projeto_tarefa_pessoa (TAREFA_ID, COLABORADOR_ID, PAPEL, HORAS_ALOCADAS) VALUES (:tarefa, :c, :papel, :horas)`,
				{ tarefa, c, papel: x.papel === 'A' ? 'A' : 'I', horas: x.papel === 'A' && x.horas !== null ? Number(x.horas) : null }, transaction);
			pessoas++;
		}
	}

	// Dependências entre as tarefas copiadas (tipo e defasagem)
	let dependencias = 0;
	if (origens.length) {
		const lista = await consultar(`SELECT TAREFA_ID t, PREDECESSORA_ID p, TIPO tipo, DEFASAGEM_DIAS defasagem FROM ${PUB()}.projeto_tarefa_dependencia
			WHERE TAREFA_ID IN (:ids) AND PREDECESSORA_ID IN (:ids)`, { ids: origens }, transaction);
		for (const x of lista) {
			await inserir(`INSERT INTO ${PUB()}.projeto_tarefa_dependencia (TAREFA_ID, PREDECESSORA_ID, TIPO, DEFASAGEM_DIAS) VALUES (:t, :p, :tipo, :defasagem)`,
				{ t: novas.get(Number(x.t)), p: novas.get(Number(x.p)), tipo: x.tipo, defasagem: Number(x.defasagem) || 0 }, transaction);
			dependencias++;
		}
	}

	// Linha do tempo: "criada" em cada tarefa, como na inclusão pela tela
	const texto = opcoes.modelo === 'S' ? `Copiada para o modelo a partir do projeto ${o.id} - ${o.descricao}` : `Criada a partir do modelo ${o.id} - ${o.descricao}`;
	const idsNovas = [...novas.values()];
	if (idsNovas.length) {
		const criadas = await consultar(`SELECT ID id, PROJETO_ID projeto_id, ATIVIDADE_ID atividade_id, TIPO tipo FROM ${PUB()}.projeto_tarefa WHERE ID IN (:ids)`, { ids: idsNovas }, transaction);
		for (const t of criadas) await tarefas().registrarEvento(req, t, 'criada', `${t.tipo === 'M' ? 'Marco' : 'Tarefa'} ${texto.charAt(0).toLowerCase()}${texto.slice(1)}`, { origem: o.id }, transaction);
	}

	return { id, atividades: atividades.size, tarefas: novas.size, dependencias, pessoas, interessados: interessados.length, deslocamento, tarefas_novas: idsNovas };
}

/** Descrição do projeto novo: obrigatória, até 100 e sem repetir (sem diferenciar maiúsculas), como o cadastro. */
async function conferirDescricao(valor, problemas) {
	const descricao = String(valor || '').trim();
	if (!descricao) problemas.push('Informe o nome do projeto');
	else if (descricao.length > 100) problemas.push('O nome deve ter até 100 caracteres');
	else {
		const [repetido] = await consultar(`SELECT ID_PROJETO id FROM ${PUB()}.projeto WHERE UPPER(TRIM(DESCRICAO)) = :d LIMIT 1`, { d: descricao.toUpperCase() });
		if (repetido) problemas.push(`Já existe um projeto ou modelo com este nome (código ${repetido.id})`);
	}
	return descricao;
}

/** Colaboradores que precisam existir e estar ativos. */
async function conferirColaboradores(codigos, rotulo, problemas) {
	const lista = [...new Set(codigos.filter((c) => c > 0))];
	if (!lista.length) return;
	const achados = await consultar(`SELECT CODIGO codigo, IF(ATIVO = 'N', 'N', 'S') ativo FROM ${PUB()}.cad_vend WHERE CODIGO IN (:lista)`, { lista });
	const mapa = new Map(achados.map((a) => [Number(a.codigo), a]));
	for (const c of lista) {
		if (!mapa.has(c)) problemas.push(`${rotulo}: colaborador ${c} não encontrado`);
		else if (mapa.get(c).ativo === 'N') problemas.push(`${rotulo}: colaborador ${c} está inativo`);
	}
}

/** Auditoria do projeto novo e linhas de inclusão das tarefas (depois da transação; falha só vai para o console). */
async function registrarAuditoria(req, id, extra) {
	const p = cadastro();
	const projeto = await p.carregar(id);
	const { LOG, paraLog, rotulo } = p._interno;
	await auditoria.registrar(req, { ...LOG, registroId: id, acao: 'I', depois: { ...paraLog(projeto), ...extra }, descricao: rotulo(projeto) });
	return projeto;
}
async function auditarTarefas(req, ids) {
	try {
		const t = tarefas();
		const lista = [];
		for (const id of ids) {
			const tarefa = await t.carregar(id);
			if (tarefa) lista.push({ ...t.LOG, registroId: id, acao: 'I', depois: t.paraLog(tarefa), descricao: t.rotulo(tarefa) });
		}
		if (lista.length) await auditoria.registrarLote(req, lista);
	} catch (erro) {
		console.error('[Projeto] Auditoria das tarefas copiadas:', erro && erro.message);
	}
}

const resposta = (r, projeto) => ({
	id: helper.verificarCodificarPk(r.id), id_projeto: r.id, descricao: projeto ? projeto.descricao : null,
	copiados: { atividades: r.atividades, tarefas: r.tarefas, dependencias: r.dependencias, pessoas_das_tarefas: r.pessoas, interessados: r.interessados },
	deslocamento_dias: r.deslocamento,
});

async function semColunas(res) {
	if (await filtrosProjeto.temModelo()) return false;
	res.status(422).json({ message: 'Os modelos de projeto ainda não estão disponíveis nesta base; peça ao suporte para atualizar o banco (script_projetos_modelos.sql).' });
	return true;
}

/** POST /projeto/:id/salvar_modelo — copia o projeto num modelo novo (1023.06). Corpo: { descricao }. */
module.exports.salvarModelo = async function (req, res) {
	const p = cadastro()._interno;
	if (!await helper.verificarPermissao(p.PERMISSAO_MODELOS, req.userId)) {
		return res.status(403).json({ message: `Você não tem permissão para criar modelos de projeto.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${p.CAMINHO_PERMISSAO} &gt; Marcar Modelos de projeto (1023.06)</small>` });
	}
	try {
		if (await semColunas(res)) return;
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const o = codigo ? await origem(codigo) : null;
		if (!o) return res.status(404).json({ message: 'Projeto não encontrado.' });
		const body = req.body || {};
		const problemas = [];
		const descricao = await conferirDescricao(body.descricao ?? body.nome, problemas);
		if (problemas.length) return erro422(res, problemas);

		const r = await p.emTransacao((transaction) => copiar(req, o, { descricao, modelo: 'S', clienteId: 0, inicio: null }, transaction));
		const projeto = await registrarAuditoria(req, r.id, { copiado_de: `${o.id} - ${o.descricao}` });
		await auditarTarefas(req, r.tarefas_novas);
		res.json(resposta(r, projeto));
	} catch (erro) {
		console.log(erro);
		res.status(500).json({ message: 'Erro ao salvar o projeto como modelo.', erro: erro.message || erro });
	}
};

/**
 * POST /projeto/:id/novo_do_modelo — projeto novo a partir do modelo (1023.02). Corpo: { descricao, cliente_id,
 * data_inicio, responsavel_id, pessoas: { de: para } ou [{ de, para }] }.
 */
module.exports.novoDoModelo = async function (req, res) {
	const p = cadastro()._interno;
	if (!await helper.verificarPermissao(p.PERMISSAO_NOVO, req.userId)) return p.semPermissao(res, 'cadastrar', 'Novo (1023.02)');
	try {
		if (await semColunas(res)) return;
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const o = codigo ? await origem(codigo) : null;
		if (!o) return res.status(404).json({ message: 'Modelo de projeto não encontrado.' });
		if (o.modelo !== 'S') return res.status(422).json({ message: `O projeto ${o.id} - ${o.descricao} não é um modelo de projeto.` });

		const body = req.body || {};
		const problemas = [];
		const descricao = await conferirDescricao(body.descricao ?? body.nome, problemas);

		const inicio = dataValida(String(body.data_inicio || '').slice(0, 10));
		if (!inicio) problemas.push('Informe a data de início do projeto');

		const cliente = inteiro(body.cliente_id);
		if (!Number.isInteger(cliente) || cliente < 0) problemas.push('Cliente: código inválido');
		else if (cliente > 0) {
			const [c] = await consultar(`SELECT CODIGO, IF(ATIVO = 'N', 'N', 'S') ativo FROM ${PUB()}.cad_clie WHERE CODIGO = :c`, { c: cliente });
			if (!c) problemas.push(`Cliente ${cliente} não encontrado`);
			else if (c.ativo === 'N') problemas.push(`Cliente ${cliente} está inativo`);
		}

		// Troca das pessoas do modelo: { de: para } ou [{ de, para }]; sem troca = a mesma pessoa
		const entradas = Array.isArray(body.pessoas) ? body.pessoas.map((x) => [x && x.de, x && x.para]) : Object.entries(body.pessoas || {});
		const doModelo = new Set((await pessoasDoModelo(o.id)).map((x) => x.codigo));
		const troca = new Map();
		for (const [de, para] of entradas) {
			const a = inteiro(de);
			const b = inteiro(para);
			if (!a && !b) continue;
			if (!Number.isInteger(a) || a <= 0 || !doModelo.has(a)) { problemas.push(`Troca de pessoas: o colaborador ${de} não está no modelo`); continue; }
			if (!Number.isInteger(b) || b < 0) { problemas.push(`Troca de pessoas: código inválido para o colaborador ${a}`); continue; }
			if (b > 0 && b !== a) troca.set(a, b);
		}
		await conferirColaboradores([...troca.values()], 'Troca de pessoas', problemas);

		// Responsável: o informado; sem ele, o do modelo (trocado). Exigido com OBRIGATORIO_RESPONSAVEL_PROJETO.
		const veioResponsavel = Object.prototype.hasOwnProperty.call(body, 'responsavel_id');
		const responsavel = veioResponsavel ? inteiro(body.responsavel_id) : (troca.get(Number(o.responsavel_id)) || Number(o.responsavel_id) || 0);
		if (!Number.isInteger(responsavel) || responsavel < 0) problemas.push('Responsável: código inválido');
		else if (veioResponsavel && responsavel > 0) await conferirColaboradores([responsavel], 'Responsável', problemas);
		if (!responsavel && (await p.regras()).exigir_responsavel) problemas.push('Informe o responsável pelo projeto (exigido em Parâmetros do sistema > Projetos)');
		if (problemas.length) return erro422(res, problemas);

		const r = await p.emTransacao((transaction) => copiar(req, o, {
			descricao, modelo: 'N', clienteId: cliente, inicio, responsavelId: responsavel, troca, modeloOrigemId: o.id,
		}, transaction));
		const projeto = await registrarAuditoria(req, r.id, {});
		await auditarTarefas(req, r.tarefas_novas);
		res.json(resposta(r, projeto));
	} catch (erro) {
		console.log(erro);
		res.status(500).json({ message: 'Erro ao criar o projeto a partir do modelo.', erro: erro.message || erro });
	}
};

/** GET /projeto/:id/pessoas_modelo — pessoas que aparecem no modelo (1023.01). */
module.exports.pessoasModelo = async function (req, res) {
	const p = cadastro()._interno;
	if (!await helper.verificarPermissao(p.PERMISSAO_CONSULTAR, req.userId)) return p.semPermissao(res, 'consultar', 'Consultar (1023.01)');
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const o = codigo ? await origem(codigo) : null;
		if (!o) return res.status(404).json({ message: 'Modelo de projeto não encontrado.' });
		const pessoas = await pessoasDoModelo(o.id);
		const base = await referencia(o);
		const [qtd] = await consultar(`SELECT (SELECT COUNT(*) FROM ${PUB()}.projeto_atividades WHERE LIG_ID_PROJETO = :p) atividades`, { p: o.id });
		res.json({
			modelo: { id_projeto: o.id, descricao: o.descricao, modelo: o.modelo === 'S' ? 'S' : 'N', inicio: base, responsavel_id: o.responsavel_id || null },
			atividades: Number(qtd.atividades) || 0, tarefas: (await tarefasDaOrigem(o.id)).length, pessoas,
		});
	} catch (erro) {
		console.log(erro);
		res.status(500).json({ message: 'Erro ao carregar as pessoas do modelo.' });
	}
};

module.exports._interno = { copiar, pessoasDoModelo, tarefasDaOrigem, referencia, origem };
