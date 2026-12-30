const b = require('./banco');
const c = require('./catalogo');
const regras = require('./regras');
const filtros = require('./filtros');
const segredo = require('./segredo');
const demander = require('./demander');
const rotasIntegracao = require('../../../utils/token_api_rotas');
const { compilar } = require('../../../utils/filtro_avancado');
const colunasGrid = require('../../../utils/colunas_grid');

/*
 * Leituras dos Parâmetros da API: listagem (TFrmConsultaParametroAPISAX: busca por código, descrição ou token),
 * um parâmetro completo para o formulário e as opções da tela.
 */

const LIMITE_PAGINA = 100;
const LIMITE_EXPORTACAO = 100000;

const COLABORADOR = () => `LEFT JOIN ${b.PUB()}.cad_vend v ON v.CODIGO = p.COLABORADOR_ID`;
const NOME_COLABORADOR = "TRIM(COALESCE(NULLIF(TRIM(v.NOME), ''), v.APELIDO))";

/**
 * Listagem (busca por código, descrição, usuário, usuário de integração ou o token completo). O token sai mascarado
 * (o completo só pela ação "Ver token", com permissão). q: texto, ativo, tipo, avancado (JSON do filtro avançado),
 * colunas (a,b,c), ordem (JSON [{ campo, ordem }]), somente_total=1, offset, limit (-1 = todos, para a exportação).
 */
async function listar(q = {}, req = null) {
	const permitido = await filtros.permitido(req);
	const textoBusca = String(q.texto || '').trim();
	const where = [];
	const rep = {};
	if (textoBusca) {
		where.push(`(CAST(p.ID AS CHAR) = :exato OR p.DESCRICAO LIKE :parte OR p.USERNAME LIKE :parte OR ${NOME_COLABORADOR} LIKE :parte
			OR p.TOKEN = :exato OR p.TOKEN_HASH = SHA2(:exato, 256))`);
		Object.assign(rep, { exato: textoBusca, parte: `%${textoBusca}%` });
	}
	if (q.ativo === 'S' || q.ativo === 'N') {
		where.push("IFNULL(p.ATIVO, 'S') = :ativo");
		rep.ativo = q.ativo;
	}
	if (q.tipo === 'APLICACAO' || q.tipo === 'INTEGRACAO') {
		where.push("IFNULL(p.TIPO, 'APLICACAO') = :tipo");
		rep.tipo = q.tipo;
	}
	if (q.avancado) {
		const compilado = compilar(q.avancado, filtros.campos(), { permitido });
		if (compilado.sql) {
			where.push(`(${compilado.sql})`);
			Object.assign(rep, compilado.repl);
		}
	}
	const filtro = where.length ? `WHERE ${where.join(' AND ')}` : '';
	const de = `FROM ${b.PRI()}.parametro_api_sax p ${COLABORADOR()} ${filtro}`;
	const [{ total }] = await b.consultar(`SELECT COUNT(*) AS total ${de}`, rep);
	if (String(q.somente_total) === '1') return { total: Number(total) || 0 };

	const catalogo = filtros.colunas();
	const escolhidas = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, permitido) : [];
	let ordem = 'p.ID';
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		const exp = pedida && (filtros.ORDENACOES[pedida.campo] || colunasGrid.ordemDa(catalogo, escolhidas, pedida.campo));
		if (exp) ordem = `${exp} ${direcao}, p.ID`;
	} catch (e) { /* ordem inválida: a padrão */ }
	const todos = String(q.limit) === '-1';
	const limit = todos ? LIMITE_EXPORTACAO : Math.min(Math.max(Number(q.limit) || 25, 1), LIMITE_PAGINA);
	const offset = todos ? 0 : Math.max(Number(q.offset) || 0, 0);
	const linhas = await b.consultar(`SELECT p.ID, p.DESCRICAO, p.TOKEN, p.TOKEN_PREFIXO, p.USERNAME, p.ATIVO, p.TIPO, p.COLABORADOR_ID,
		p.VALIDADE, p.ACEITA_TOKEN_DIRETO_ATE, p.LIMITE_MINUTO, p.IPS_PERMITIDOS, p.ULTIMO_USO, p.ULTIMO_IP, p.ULTIMA_FORMA,
		${NOME_COLABORADOR} AS COLABORADOR_NOME, v.ATIVO AS COLABORADOR_ATIVO${colunasGrid.selectExtra(catalogo, escolhidas)}
		${de} ORDER BY ${ordem} LIMIT ${limit} OFFSET ${offset}`, rep);
	return {
		total: Number(total) || 0,
		data: linhas.map((r) => {
			const item = {
				id: r.ID, descricao: r.DESCRICAO || '', tipo: r.TIPO || 'APLICACAO',
				mascarado: r.TOKEN ? regras.mascararToken(r.TOKEN) : regras.mascararPrefixo(r.TOKEN_PREFIXO),
				usuario: r.USERNAME || '', ativo: regras.sn(r.ATIVO ?? 'S'), principal: r.ID === 1,
				colaborador_id: r.COLABORADOR_ID ? Number(r.COLABORADOR_ID) : null, colaborador_nome: r.COLABORADOR_NOME || '',
				colaborador_ativo: r.COLABORADOR_ATIVO ? regras.sn(r.COLABORADOR_ATIVO) : '',
				validade: regras.data(r.VALIDADE), direto_ate: regras.data(r.ACEITA_TOKEN_DIRETO_ATE),
				limite_minuto: r.LIMITE_MINUTO ? Number(r.LIMITE_MINUTO) : null, ips_permitidos: r.IPS_PERMITIDOS || '',
				ultimo_uso: regras.dataHora(r.ULTIMO_USO), ultimo_ip: r.ULTIMO_IP || '', ultima_forma: r.ULTIMA_FORMA || '',
			};
			for (const c of escolhidas) if (catalogo[c].sql) item[`col_${c}`] = r[`col_${c}`];
			return item;
		}),
	};
}

/** Um parâmetro completo (token inteiro, sem a senha), ou null. travar: SELECT ... FOR UPDATE. */
async function ler(id, { t = null, travar = false } = {}) {
	const [r] = await b.consultar(`SELECT * FROM ${b.PRI()}.parametro_api_sax WHERE ID = :id${travar ? ' FOR UPDATE' : ''}`, { id }, t);
	if (!r) return null;
	const dados = regras.deColunas(r);
	if (dados.colaborador_id) {
		const [v] = await b.consultar(`SELECT CODIGO, ${NOME_COLABORADOR} AS NOME, ATIVO, BLOQUEADO, SUPERVISOR, INTEGRACAO FROM ${b.PUB()}.cad_vend v WHERE CODIGO = :c`, { c: dados.colaborador_id }, t);
		dados.colaborador = v ? {
			codigo: Number(v.CODIGO), nome: v.NOME || '', ativo: regras.sn(v.ATIVO), bloqueado: regras.sn(v.BLOQUEADO),
			supervisor: regras.sn(v.SUPERVISOR), integracao: regras.sn(v.INTEGRACAO),
		} : null;
	}
	// Empresas liberadas (null = todas): a Demander usa a única com a integração ativa
	dados.empresas = await demander.empresasDoToken(id, r.PERMITIR_TODAS_EMPRESAS, t);
	dados.principal = id === 1;
	return dados;
}

/** Catálogo da tela. demander: empresas com a integração ativa que o usuário vê (vazio: o acesso da Demander não aparece). */
async function opcoes(req = null) {
	return {
		limites: c.LIMITES,
		tipos: regras.TIPOS.map((codigo) => ({ codigo, nome: regras.ROTULO_TIPO[codigo] })),
		rotas: rotasIntegracao.listar(),
		// O token de integração criado agora poderá ser visto de novo por um supervisor?
		ver_depois: await segredo.disponivel(),
		demander: { empresas: await demander.empresasAtivas(req) },
	};
}

/** Colaboradores de integração (para escolher o do token): ativos primeiro, com quantos tokens cada um tem. */
async function colaboradoresIntegracao() {
	const linhas = await b.consultar(`SELECT v.CODIGO, ${NOME_COLABORADOR} AS NOME, v.ATIVO, v.BLOQUEADO, v.SUPERVISOR,
		(SELECT COUNT(*) FROM ${b.PRI()}.parametro_api_sax p WHERE p.COLABORADOR_ID = v.CODIGO) AS TOKENS
		FROM ${b.PUB()}.cad_vend v WHERE v.INTEGRACAO = 'S' ORDER BY v.ATIVO DESC, NOME`);
	return linhas.map((v) => ({
		codigo: Number(v.CODIGO), nome: v.NOME || '', ativo: regras.sn(v.ATIVO), bloqueado: regras.sn(v.BLOQUEADO),
		supervisor: regras.sn(v.SUPERVISOR), tokens: Number(v.TOKENS) || 0,
	}));
}

module.exports = { listar, ler, opcoes, colaboradoresIntegracao, NOME_COLABORADOR, LIMITE_PAGINA };
