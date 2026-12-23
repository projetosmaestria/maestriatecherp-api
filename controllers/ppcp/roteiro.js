const { QueryTypes } = require('sequelize');
const dbProducao = require('../../databases/sq_producao');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const visibilidade = require('../../utils/visibilidade_producao');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtrosRoteiro = require('./roteiro_filtros');
const servico = require('../../services/ppcp/roteiro');

const SQL = filtrosRoteiro.sql;

/*
 * Cadastro PPCP > Roteiros de produção (equivalente web de u_consultaroteiroperacoes.pas e
 * u_cadastroroteirooperacoes.pas do desktop). Tabelas do banco _producao:
 *   operacoes     cabeçalho: CODIGO, COD_PRODUTO, ROTEIRO (número do roteiro no produto), SETOR (principal.setores)
 *   itemoperacao  etapas: OPERACAO -> operacoes.CODIGO, SEQUENCIA, DESCRICAO, célula, recurso, ferramenta e tempos
 * As OPs copiam as etapas para operacao_producao (CODIGO_OP = itemoperacao.CODIGO); alterar o roteiro não muda OP já gerada.
 * Rotas em routes/ppcp/operacoes.js (gravação com 1007.02/.03/.04 pelo middleware permissao_ppcp).
 *
 * Regras do desktop mantidas: produto, número do roteiro, setor e ao menos uma etapa obrigatórios; o par produto +
 * número do roteiro não se repete; número sugerido = maior roteiro do produto + 1; cada etapa exige descrição, célula
 * de trabalho e recurso, ferramenta opcional; tempos no formato horas:minutos:segundos; o produto não muda depois de gravado.
 * Diferenças: a exclusão leva as etapas junto (o desktop apagava só o cabeçalho e deixava as etapas órfãs) e é
 * bloqueada quando há OP em aberto gerada pelo roteiro ou apontamento nas operações geradas por ele.
 *
 * Roteiro por grupo de produtos (só no SAX Web, scripts_banco/script_roteiro_grupo.sql): "Roteiro para" Produto
 * (COD_PRODUTO > 0) ou Grupo de produtos (COD_PRODUTO = 0, GRUPO_ID > 0, numerado dentro do grupo, padrão em
 * cad_pgru.ROTEIRO_PADRAO). Vale para os produtos do grupo que não têm roteiro próprio (regra em services/ppcp/roteiro.js).
 * O tipo, o produto e o grupo não mudam depois de gravados (para outro produto ou grupo, "Duplicar"). Grupo inativo
 * não é aceito em roteiro novo. Sem o script na base, o tipo Grupo responde 422 e o resto segue como antes.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements, opcoes = {}) => dbProducao.query(sql, { replacements, type: QueryTypes.SELECT, ...opcoes });
const executar = (sql, replacements, opcoes = {}) => dbProducao.query(sql, { replacements, ...opcoes });

const MAX_ETAPAS = 200;
const MAX_HORAS = 999;

// Auditoria (xlog.log_alteracao): nomes como aparecem na tela; as etapas entram como "Etapa 1", "Etapa 2"...
const LOG = { tabela: 'operacoes', entidade: 'Roteiro de produção' };
const ROTULOS = { tipo: 'Roteiro para', produto: 'Produto', grupo: 'Grupo de produtos', roteiro: 'Número do roteiro', setor: 'Setor de estoque' };
const TIPOS = { P: 'Produto', G: 'Grupo de produtos' };
const SEM_SCRIPT = 'Para cadastrar roteiro por grupo de produtos, a base precisa do ajuste "roteiro por grupo" (avise o suporte); por enquanto cadastre o roteiro no produto';

// "Aplica-se a": o nome do produto ou, no roteiro de grupo, o nome do grupo
const APLICA = () => (servico.grupoNaBase() ? 'COALESCE(p.DESCRICAO, g.NOME)' : 'p.DESCRICAO');
const ORDENACOES = {
	produto: APLICA, roteiro: 'o.ROTEIRO', setor: 's.NOME', etapas: 'e.etapas', tempo_total: 'e.tempo', setup_total: 'e.setup', codigo: 'o.CODIGO',
	tipo: () => SQL.TIPO(), grupo: 'grupo_nome', produtos_usam: 'produtos_usam',
};
const ordemSql = (campo) => (typeof ORDENACOES[campo] === 'function' ? ORDENACOES[campo]() : ORDENACOES[campo]);

const inteiro = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const texto = (v) => String(v ?? '').trim();

/** "h:mm", "hh:mm:ss" ou "hhh:mm:ss" -> "hh:mm:ss"; null se inválido. */
function tempoValido(valor) {
	const t = texto(valor);
	if (!t) return '00:00:00';
	// Só os minutos (como a tela aceita)
	if (/^\d{1,5}$/.test(t)) return Number(t) <= MAX_HORAS * 60 ? servico.hhmmss(Number(t) * 60) : null;
	const m = /^(\d{1,4}):([0-5]?\d)(?::([0-5]?\d))?$/.exec(t);
	if (!m || Number(m[1]) > MAX_HORAS) return null;
	return servico.hhmmss(Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] || 0));
}

/*
 * Colunas do cabeçalho com o produto e o grupo (o do roteiro de grupo, apelido g, ou o do produto, apelido gp).
 * Chame servico.temRoteiroGrupo() antes: sem o script, o grupo é sempre o do produto.
 */
function camposCabecalho() {
	const comGrupo = servico.grupoNaBase();
	return {
		campos: `o.CODIGO codigo, o.COD_PRODUTO produto_id, ${comGrupo ? 'IF(o.COD_PRODUTO = 0, o.GRUPO_ID, 0)' : '0'} grupo_id, ${SQL.TIPO()} tipo,
		       o.ROTEIRO roteiro, o.SETOR setor_id,
		       TRIM(p.DESCRICAO) produto, TRIM(p.NUM_ORIGINAL) referencia, p.ATIVO produto_ativo, p.ROTEIRO_PADRAO roteiro_padrao, p.GRUPO produto_grupo_id,
		       TRIM(${comGrupo ? 'COALESCE(g.NOME, gp.NOME)' : 'gp.NOME'}) grupo_nome, ${comGrupo ? 'COALESCE(g.ATIVO, gp.ATIVO)' : 'gp.ATIVO'} grupo_ativo,
		       ${comGrupo ? 'g.ROTEIRO_PADRAO' : 'NULL'} grupo_padrao, ${SQL.PRODUTOS_USAM()} produtos_usam, TRIM(s.NOME) setor`,
		juncoes: `LEFT JOIN ${P()}_publico.cad_prod p ON p.CODIGO = o.COD_PRODUTO AND o.COD_PRODUTO > 0
		  ${comGrupo ? `LEFT JOIN ${P()}_publico.cad_pgru g ON g.CODIGO = o.GRUPO_ID AND o.COD_PRODUTO = 0 AND o.GRUPO_ID > 0` : ''}
		  LEFT JOIN ${P()}_publico.cad_pgru gp ON gp.CODIGO = p.GRUPO
		  LEFT JOIN ${P()}_principal.setores s ON s.CODIGO = o.SETOR`,
	};
}

/** Base da listagem: cabeçalho, produto ou grupo, setor e o resumo das etapas de cada roteiro. */
function selectBase(extras = '') {
	const { campos, juncoes } = camposCabecalho();
	return `
		SELECT ${campos}, COALESCE(e.etapas, 0) etapas, COALESCE(e.tempo, 0) tempo_seg, COALESCE(e.setup, 0) setup_seg, e.celulas${extras}
		  FROM operacoes o
		  ${juncoes}
		  LEFT JOIN (
		        SELECT i.OPERACAO, COUNT(*) etapas, SUM(${servico.segundosSql('i.TEMPO_PREV')}) tempo, SUM(${servico.segundosSql('i.SETUP')}) setup,
		               GROUP_CONCAT(c.NOME ORDER BY i.SEQUENCIA, i.CODIGO SEPARATOR '||') celulas
		          FROM itemoperacao i LEFT JOIN celulas_trab c ON c.CODIGO = i.COD_CELULA_TER
		         WHERE i.OPERACAO IS NOT NULL
		         GROUP BY i.OPERACAO) e ON e.OPERACAO = o.CODIGO`;
}

// Padrão: no produto, cad_prod.ROTEIRO_PADRAO (vazio = 1, como o desktop); no grupo, cad_pgru.ROTEIRO_PADRAO
const ehPadrao = (l) => (l.tipo === 'G' ? Number(l.roteiro) === Number(l.grupo_padrao) : Number(l.roteiro) === (Number(l.roteiro_padrao) || 1));

// Linha da listagem como a tela recebe
function paraLista(l) {
	const celulas = [...new Set(String(l.celulas || '').split('||').map((c) => c.trim()).filter(Boolean))];
	const extras = Object.fromEntries(Object.entries(l).filter(([k]) => k.startsWith('col_')));
	const grupo = l.tipo === 'G';
	return {
		codigo: helper.verificarCodificarPk(l.codigo), roteiro: Number(l.roteiro) || 0, roteiro_padrao: ehPadrao(l), tipo: grupo ? 'G' : 'P',
		produto_id: grupo ? '' : helper.verificarCodificarPk(l.produto_id), produto: l.produto || '', referencia: l.referencia || '', produto_ativo: l.produto_ativo !== 'N',
		grupo_id: Number(l.grupo_id) || 0, grupo_nome: l.grupo_nome || '', grupo_ativo: l.grupo_ativo !== 'N', produtos_usam: Number(l.produtos_usam) || 0,
		setor_id: Number(l.setor_id) || 0, setor: l.setor || '', etapas: Number(l.etapas) || 0,
		tempo_total: servico.hhmmss(l.tempo_seg), setup_total: servico.hhmmss(l.setup_seg), celulas, ...extras,
	};
}

/** GET /operacoes/filtros — catálogo do filtro avançado. */
module.exports.filtros = (req, res) => filtrosRoteiro.catalogo(req, res);

/** GET /operacoes — listagem com busca, filtros, filtro avançado, colunas escolhidas e paginação. */
module.exports.index = async function (req, res) {
	try {
		const q = req.query;
		// Catálogo do filtro/colunas usa as colunas FERRAMENTA_TIPO e GRUPO_ID quando existem
		const [, comGrupo] = await Promise.all([servico.temTipoFerramenta(), servico.temRoteiroGrupo()]);
		const where = ['1 = 1'];
		const repl = {};

		const busca = texto(q.texto);
		if (busca) {
			repl.busca = `%${busca}%`;
			const partes = ['p.DESCRICAO LIKE :busca', 'p.NUM_ORIGINAL LIKE :busca', 'EXISTS (SELECT 1 FROM itemoperacao bi WHERE bi.OPERACAO = o.CODIGO AND bi.DESCRICAO LIKE :busca)'];
			if (comGrupo) partes.push('g.NOME LIKE :busca');
			if (/^\d+$/.test(busca)) {
				repl.numero = Number(busca);
				partes.push('o.COD_PRODUTO = :numero', 'o.CODIGO = :numero');
			}
			where.push(`(${partes.join(' OR ')})`);
		}
		const produto = inteiro(q.produto_id || q.cod_produto || '');
		if (produto) { where.push('o.COD_PRODUTO = :produto'); repl.produto = produto; }
		// Roteiro para: P = produto, G = grupo de produtos; grupo_id = roteiros do grupo e dos produtos do grupo
		if (q.tipo === 'P' || q.tipo === 'G') where.push(`${SQL.TIPO()} = '${q.tipo}'`);
		const grupo = inteiro(q.grupo_id || '');
		if (grupo) { where.push(`(p.GRUPO = :grupo${comGrupo ? ' OR g.CODIGO = :grupo' : ''})`); repl.grupo = grupo; }
		const setor = inteiro(q.setor_id || '');
		if (setor) { where.push('o.SETOR = :setor'); repl.setor = setor; }
		const celula = inteiro(q.celula_id || '');
		if (celula) { where.push('EXISTS (SELECT 1 FROM itemoperacao ci WHERE ci.OPERACAO = o.CODIGO AND ci.COD_CELULA_TER = :celula)'); repl.celula = celula; }
		if (q.uso === 'abertas') where.push(`EXISTS (SELECT 1 FROM operacao_producao op JOIN itemoperacao i ON i.CODIGO = op.CODIGO_OP JOIN producoes pr ON pr.CODIGO = op.PRODUCAO WHERE i.OPERACAO = o.CODIGO AND pr.SITUACAO = 'A')`);
		if (q.uso === 'nunca') where.push('NOT EXISTS (SELECT 1 FROM operacao_producao op JOIN itemoperacao i ON i.CODIGO = op.CODIGO_OP WHERE i.OPERACAO = o.CODIGO)');

		// Filtro avançado (JSON, catálogo em controllers/ppcp/roteiro_filtros.js)
		if (q.avancado) {
			try {
				const compilado = compilar(q.avancado, filtrosRoteiro.campos(), { permitido: await filtrosRoteiro.permitido(req) });
				if (compilado.sql) { where.push(compilado.sql); Object.assign(repl, compilado.repl); }
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}

		// OPs geradas/em aberto e última OP (colunas e filtro avançado) só contam as empresas liberadas ao usuário
		const empresas = await visibilidade.condicao(req, 'pr');
		const comEmpresas = (sql) => sql.split(filtrosRoteiro.EMPRESAS).join(empresas);
		const base = selectBase();
		const condicao = comEmpresas(where.join(' AND '));
		const [{ total }] = await consultar(`SELECT COUNT(*) total FROM (${base} WHERE ${condicao}) x`, repl);
		if (q.somente_total === '1') return res.json({ total: Number(total) });

		// Colunas escolhidas na grid que não estão na base (devolvidas como col_<chave>)
		const catalogo = filtrosRoteiro.colunas();
		const escolhidas = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas) : [];
		const extras = comEmpresas(colunasGrid.selectExtra(catalogo, escolhidas));

		const desempate = `${APLICA()} ASC, o.ROTEIRO ASC`;
		let ordem = desempate;
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
			const extra = pedida && colunasGrid.ordemDa(catalogo, escolhidas, pedida.campo);
			if (pedida && ORDENACOES[pedida.campo]) ordem = `${ordemSql(pedida.campo)} ${direcao}, ${desempate}`;
			else if (extra) ordem = `${extra} ${direcao}, ${desempate}`;
		} catch (e) { /* ordem inválida: usa a padrão */ }

		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		const pagina = limit > 0 ? ` LIMIT ${limit} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
		const linhas = await consultar(`${selectBase(extras)} WHERE ${condicao} ORDER BY ${ordem}${pagina}`, repl);
		res.json({ total: Number(total), data: linhas.map(paraLista) });
	} catch (erro) {
		console.error('Listagem de roteiros:', erro);
		res.status(500).json({ message: 'Erro ao consultar os roteiros de produção.' });
	}
};

// Cabeçalho do roteiro com os nomes do produto ou do grupo e do setor
async function cabecalho(codigo, opcoes = {}) {
	await servico.temRoteiroGrupo();
	const { campos, juncoes } = camposCabecalho();
	const [r] = await consultar(`SELECT ${campos} FROM operacoes o ${juncoes} WHERE o.CODIGO = :codigo`, { codigo }, opcoes);
	return r || null;
}

// Nome do roteiro nas mensagens e no log: "Produto X - roteiro 1" ou "Grupo Y - roteiro 2"
const nomeRoteiro = (r) => (r.tipo === 'G' ? `Grupo ${r.grupo_nome || r.grupo_id}` : (r.produto || `Produto ${r.produto_id}`)) + ` - roteiro ${r.roteiro}`;

/*
 * Produtos do grupo e o roteiro que cada um usa: total de produtos fabricados do grupo (ativos e com estrutura), os que têm roteiro próprio
 * e, para o roteiro de grupo, os que o usam (sem roteiro próprio, quando ele é o padrão do grupo ou o de menor número).
 */
async function usoNoGrupo(r, opcoes = {}) {
	if (r.tipo !== 'G') return null;
	const grupo = Number(r.grupo_id);
	const [u] = await consultar(`
		SELECT COUNT(*) produtos, SUM(EXISTS (SELECT 1 FROM operacoes op4 WHERE op4.COD_PRODUTO = pu.CODIGO)) com_proprio
		  FROM ${P()}_publico.cad_prod pu WHERE pu.GRUPO = :grupo AND ${SQL.FABRICADO('pu')}`, { grupo }, opcoes);
	const produtos = Number(u.produtos) || 0;
	const comProprio = Number(u.com_proprio) || 0;
	return { produtos, com_proprio: comProprio, sem_proprio: produtos - comProprio, usam: Number(r.produtos_usam) || 0 };
}

// Uso do roteiro pelas OPs: total, em aberto (visíveis ou não) e operações com apontamento
async function usoEmOps(codigo, opcoes = {}) {
	const [u] = await consultar(`
		SELECT COUNT(DISTINCT op.PRODUCAO) total,
		       COUNT(DISTINCT IF(pr.SITUACAO = 'A', op.PRODUCAO, NULL)) abertas,
		       (SELECT COUNT(*) FROM apontamento_detalhe d JOIN operacao_producao op2 ON op2.COD_BARRAS = d.LIG_ID_OPERACAO
		          JOIN itemoperacao i2 ON i2.CODIGO = op2.CODIGO_OP WHERE i2.OPERACAO = :codigo) apontamentos
		  FROM operacao_producao op
		  JOIN itemoperacao i ON i.CODIGO = op.CODIGO_OP
		  LEFT JOIN producoes pr ON pr.CODIGO = op.PRODUCAO
		 WHERE i.OPERACAO = :codigo`, { codigo }, opcoes);
	return { total: Number(u.total) || 0, abertas: Number(u.abertas) || 0, apontamentos: Number(u.apontamentos) || 0 };
}

const numeroOuZero = (v) => (Number(v) ? Number(v) : 0);

function etapaParaTela(e) {
	return {
		codigo: helper.verificarCodificarPk(e.codigo), sequencia: Number(e.sequencia) || 0, descricao: e.descricao || '',
		cod_celula_ter: Number(e.cod_celula_ter) || 0, celula: e.celula || '', celula_externa: e.celula_tipo === 'E',
		cod_recurso: Number(e.cod_recurso) || 0, recurso: e.recurso || '',
		ferramenta: Number(e.ferramenta) || 0, ferramenta_tipo: e.ferramenta_tipo === 'C' ? 'C' : 'F',
		ferramenta_nome: e.ferramenta_nome || (Number(e.ferramenta) ? `${e.ferramenta_tipo === 'C' ? 'Conjunto' : 'Ferramenta'} ${e.ferramenta}` : ''),
		ferramenta_referencia: e.ferramenta_referencia || '',
		tempo_prev: tempoValido(e.tempo_prev) || '00:00:00', setup: tempoValido(e.setup) || '00:00:00', lote_padrao: numeroOuZero(e.lote_padrao),
	};
}

function roteiroParaTela(r, etapas, uso, grupoUso = null) {
	const lista = etapas.map(etapaParaTela);
	const ehGrupo = r.tipo === 'G';
	return {
		codigo: helper.verificarCodificarPk(r.codigo), roteiro: Number(r.roteiro) || 0, tipo: ehGrupo ? 'G' : 'P',
		roteiro_padrao: ehPadrao(r),
		produto_id: ehGrupo ? '' : helper.verificarCodificarPk(r.produto_id),
		produto: ehGrupo ? { codigo: '', descricao: '', referencia: '', ativo: true }
			: { codigo: helper.verificarCodificarPk(r.produto_id), descricao: r.produto || '', referencia: r.referencia || '', ativo: r.produto_ativo !== 'N' },
		grupo_id: ehGrupo ? Number(r.grupo_id) : 0,
		grupo: { codigo: ehGrupo ? Number(r.grupo_id) : Number(r.produto_grupo_id) || 0, nome: r.grupo_nome || '', ativo: r.grupo_ativo !== 'N', do_roteiro: ehGrupo },
		produtos_grupo: grupoUso,
		setor_id: Number(r.setor_id) || 0, setor: { codigo: Number(r.setor_id) || 0, nome: r.setor || '' },
		etapas: lista,
		tempo_total: servico.hhmmss(lista.reduce((s, e) => s + servico.segundos(e.tempo_prev), 0)),
		setup_total: servico.hhmmss(lista.reduce((s, e) => s + servico.segundos(e.setup), 0)),
		ops: uso,
	};
}

// Roteiro no formato do log: vínculos pelo nome e cada etapa numa linha
function paraLog(r, etapas) {
	if (!r) return null;
	const ehGrupo = r.tipo === 'G';
	const log = {
		tipo: TIPOS[ehGrupo ? 'G' : 'P'],
		produto: ehGrupo ? '' : `${r.produto || 'Produto'} (${r.produto_id})`,
		grupo: ehGrupo ? `${r.grupo_nome || 'Grupo'} (${r.grupo_id})` : '',
		roteiro: String(r.roteiro),
		setor: r.setor_id ? `${r.setor || 'Setor'} (${r.setor_id})` : '',
	};
	etapas.map(etapaParaTela).forEach((e, i) => {
		log[`etapa_${i + 1}`] = [
			e.descricao, `Célula: ${e.celula || e.cod_celula_ter}`, `Recurso: ${e.recurso || e.cod_recurso}`,
			e.ferramenta ? `${e.ferramenta_tipo === 'C' ? 'Conjunto' : 'Ferramenta'}: ${e.ferramenta_nome}` : '', `Tempo previsto: ${e.tempo_prev}`, `Setup: ${e.setup}`,
			e.lote_padrao ? `Lote padrão: ${e.lote_padrao.toLocaleString('pt-BR')}` : '',
		].filter(Boolean).join(' · ');
	});
	return log;
}

function rotulos(...logs) {
	const lista = { ...ROTULOS };
	logs.filter(Boolean).forEach((l) => Object.keys(l).filter((k) => k.startsWith('etapa_')).forEach((k) => { lista[k] = `Etapa ${k.slice(6)}`; }));
	return lista;
}

/** GET /operacoes/:id — cabeçalho, etapas e uso em OPs. */
module.exports.read = async function (req, res) {
	try {
		const codigo = inteiro(req.params.id);
		const r = await cabecalho(codigo);
		if (!r) return res.status(404).json({ message: 'Roteiro de produção não encontrado.' });
		const [etapas, uso, grupoUso] = await Promise.all([servico.etapasDoRoteiro(codigo), usoEmOps(codigo), usoNoGrupo(r)]);
		res.json(roteiroParaTela(r, etapas, uso, grupoUso));
	} catch (erro) {
		console.error('Roteiro de produção:', erro);
		res.status(500).json({ message: 'Erro ao consultar o roteiro de produção.' });
	}
};

/**
 * GET /operacoes/proximo?produto_id= ou ?grupo_id= — número sugerido para o novo roteiro do produto ou do grupo e os
 * roteiros que ele já tem; no grupo, também quantos produtos ativos do grupo não têm roteiro próprio (os que vão usá-lo).
 */
module.exports.proximo = async function (req, res) {
	try {
		const produto = inteiro(req.query.produto_id || '');
		const grupo = produto ? 0 : inteiro(req.query.grupo_id || '');
		const comGrupo = await servico.temRoteiroGrupo();
		let roteiros = [];
		let produtosGrupo = null;
		if (produto) roteiros = await consultar('SELECT CODIGO codigo, ROTEIRO roteiro FROM operacoes WHERE COD_PRODUTO = :produto ORDER BY ROTEIRO', { produto });
		else if (grupo && comGrupo) {
			roteiros = await consultar('SELECT CODIGO codigo, ROTEIRO roteiro FROM operacoes WHERE COD_PRODUTO = 0 AND GRUPO_ID = :grupo ORDER BY ROTEIRO', { grupo });
			produtosGrupo = await usoNoGrupo({ tipo: 'G', grupo_id: grupo, produtos_usam: 0 });
		}
		const maior = roteiros.reduce((m, r) => Math.max(m, Number(r.roteiro) || 0), 0);
		res.json({
			roteiro: maior + 1, roteiros: roteiros.map((r) => ({ codigo: helper.verificarCodificarPk(r.codigo), roteiro: Number(r.roteiro) })),
			produtos_grupo: produtosGrupo, roteiro_grupo_disponivel: comGrupo,
		});
	} catch (erro) {
		console.error('Próximo roteiro:', erro);
		res.status(500).json({ message: 'Erro ao consultar os roteiros do produto.' });
	}
};

async function existe(sql, codigo) {
	const [l] = await consultar(sql, { codigo });
	return l || null;
}

/**
 * Valida o corpo e monta o que será gravado: { cabecalho, etapas, problemas }.
 * Roteiro para: tipo P (produto_id) ou G (grupo_id); sem tipo, vale o que vier preenchido (produto, senão grupo).
 * atual: cabeçalho gravado (alteração) — o tipo, o produto e o grupo não mudam; setor inativo já gravado continua aceito.
 */
async function montar(body, atual = null) {
	const problemas = [];
	const cab = { produto: 0, grupo: 0 };
	const comGrupo = await servico.temRoteiroGrupo();

	if (atual) {
		cab.tipo = atual.tipo === 'G' ? 'G' : 'P';
		if (cab.tipo === 'G') cab.grupo = Number(atual.grupo_id);
		else cab.produto = Number(atual.produto_id);
	} else {
		const pedido = String(body.tipo || '').toUpperCase();
		cab.tipo = pedido === 'G' || (pedido !== 'P' && !inteiro(body.produto_id ?? body.cod_produto ?? '') && inteiro(body.grupo_id ?? '')) ? 'G' : 'P';
		if (cab.tipo === 'P') {
			cab.produto = inteiro(body.produto_id ?? body.cod_produto ?? '');
			if (!cab.produto) problemas.push('Informe o produto');
			else if (!(await existe(`SELECT CODIGO FROM ${P()}_publico.cad_prod WHERE CODIGO = :codigo`, cab.produto))) problemas.push('Produto não encontrado');
		} else if (!comGrupo) {
			problemas.push(SEM_SCRIPT);
		} else {
			cab.grupo = inteiro(body.grupo_id ?? '');
			if (!cab.grupo) problemas.push('Informe o grupo de produtos');
			else {
				const g = await existe(`SELECT CODIGO, ATIVO ativo FROM ${P()}_publico.cad_pgru WHERE CODIGO = :codigo`, cab.grupo);
				if (!g) problemas.push('Grupo de produtos não encontrado');
				else if (g.ativo === 'N') problemas.push('O grupo de produtos escolhido está inativo; ative o grupo ou escolha outro');
			}
		}
	}

	const numero = body.roteiro === undefined && atual ? Number(atual.roteiro) : Number(body.roteiro);
	if (!Number.isInteger(numero) || numero < 1 || numero > 9999) problemas.push('Número do roteiro inválido (de 1 a 9999)');
	else {
		cab.roteiro = numero;
		const atualCodigo = atual ? Number(atual.codigo) : 0;
		if (cab.produto) {
			const [dup] = await consultar('SELECT CODIGO codigo FROM operacoes WHERE COD_PRODUTO = :produto AND ROTEIRO = :roteiro AND CODIGO <> :atual LIMIT 1',
				{ produto: cab.produto, roteiro: numero, atual: atualCodigo });
			if (dup) problemas.push(`O produto já tem o roteiro ${numero} (código ${dup.codigo}); escolha outro número`);
		} else if (cab.grupo && comGrupo) {
			const [dup] = await consultar('SELECT CODIGO codigo FROM operacoes WHERE COD_PRODUTO = 0 AND GRUPO_ID = :grupo AND ROTEIRO = :roteiro AND CODIGO <> :atual LIMIT 1',
				{ grupo: cab.grupo, roteiro: numero, atual: atualCodigo });
			if (dup) problemas.push(`O grupo já tem o roteiro ${numero} (código ${dup.codigo}); escolha outro número`);
		}
	}

	const setor = body.setor_id === undefined && atual ? Number(atual.setor_id) : inteiro(body.setor_id ?? body.setor ?? '');
	if (!setor) problemas.push('Informe o setor de estoque');
	else {
		const s = await existe(`SELECT CODIGO, ATIVO ativo FROM ${P()}_principal.setores WHERE CODIGO = :codigo`, setor);
		if (!s) problemas.push('Setor de estoque não encontrado');
		else if (s.ativo !== 'S' && !(atual && Number(atual.setor_id) === setor)) problemas.push('O setor de estoque escolhido está inativo');
		else cab.setor = setor;
	}

	const lista = Array.isArray(body.etapas) ? body.etapas : [];
	if (!lista.length) problemas.push('Inclua ao menos uma etapa');
	if (lista.length > MAX_ETAPAS) problemas.push(`O roteiro aceita até ${MAX_ETAPAS} etapas`);

	// Cadastros usados nas etapas, conferidos de uma vez
	const codigos = (campo) => [...new Set(lista.map((e) => inteiro(e && e[campo])).filter((c) => c > 0))];
	const mapa = async (sql, lista2) => (lista2.length ? new Set((await consultar(sql, { lista: lista2 })).map((l) => Number(l.codigo))) : new Set());
	const ehConjunto = (e) => e && String(e.ferramenta_tipo || '').toUpperCase() === 'C';
	const codigosTipo = (conjunto) => [...new Set(lista.filter((e) => ehConjunto(e) === conjunto).map((e) => inteiro(e && e.ferramenta)).filter((c) => c > 0))];
	const [celulas, recursos, ferramentas, conjuntos, comTipo] = await Promise.all([
		mapa('SELECT CODIGO codigo FROM celulas_trab WHERE CODIGO IN (:lista)', codigos('cod_celula_ter')),
		mapa('SELECT CODIGO codigo FROM recursos WHERE CODIGO IN (:lista)', codigos('cod_recurso')),
		mapa('SELECT CODIGO codigo FROM ferramentas WHERE CODIGO IN (:lista)', codigosTipo(false)),
		mapa('SELECT CODIGO codigo FROM conjunto WHERE CODIGO IN (:lista)', codigosTipo(true)),
		servico.temTipoFerramenta(),
	]);

	const etapas = lista.slice(0, MAX_ETAPAS).map((e, i) => {
		const n = i + 1;
		const etapa = {
			codigo: inteiro(e && e.codigo), sequencia: n, descricao: texto(e && e.descricao),
			cod_celula_ter: inteiro(e && e.cod_celula_ter), cod_recurso: inteiro(e && e.cod_recurso), ferramenta: inteiro(e && e.ferramenta),
			ferramenta_tipo: ehConjunto(e) ? 'C' : 'F',
			tempo_prev: tempoValido(e && e.tempo_prev), setup: tempoValido(e && e.setup),
			lote_padrao: e && e.lote_padrao !== '' && e.lote_padrao !== null && e.lote_padrao !== undefined ? Number(String(e.lote_padrao).replace(',', '.')) : 0,
		};
		if (!etapa.descricao) problemas.push(`Etapa ${n}: informe a descrição`);
		else if (etapa.descricao.length > 100) problemas.push(`Etapa ${n}: a descrição deve ter até 100 caracteres`);
		if (!etapa.cod_celula_ter) problemas.push(`Etapa ${n}: informe a célula de trabalho`);
		else if (!celulas.has(etapa.cod_celula_ter)) problemas.push(`Etapa ${n}: célula de trabalho ${etapa.cod_celula_ter} não encontrada`);
		if (!etapa.cod_recurso) problemas.push(`Etapa ${n}: informe o recurso`);
		else if (!recursos.has(etapa.cod_recurso)) problemas.push(`Etapa ${n}: recurso ${etapa.cod_recurso} não encontrado`);
		if (etapa.ferramenta && etapa.ferramenta_tipo === 'C') {
			if (!comTipo) problemas.push(`Etapa ${n}: para usar conjunto na etapa, a base precisa do ajuste "ferramenta ou conjunto" (avise o suporte); por enquanto escolha uma ferramenta`);
			else if (!conjuntos.has(etapa.ferramenta)) problemas.push(`Etapa ${n}: conjunto ${etapa.ferramenta} não encontrado`);
		} else if (etapa.ferramenta && !ferramentas.has(etapa.ferramenta)) problemas.push(`Etapa ${n}: ferramenta ${etapa.ferramenta} não encontrada`);
		if (etapa.tempo_prev === null) problemas.push(`Etapa ${n}: tempo previsto inválido (use horas:minutos:segundos, até ${MAX_HORAS} horas)`);
		if (etapa.setup === null) problemas.push(`Etapa ${n}: tempo de setup inválido (use horas:minutos:segundos, até ${MAX_HORAS} horas)`);
		if (!Number.isFinite(etapa.lote_padrao) || etapa.lote_padrao < 0 || etapa.lote_padrao > 99999) problemas.push(`Etapa ${n}: lote padrão inválido (de 0 a 99.999)`);
		return etapa;
	});

	return { cabecalho: cab, etapas, problemas };
}

/** Grava as etapas do roteiro (transação): altera as que já existem, inclui as novas e exclui as retiradas. */
async function gravarEtapas(operacao, etapas, transaction) {
	const comTipo = await servico.temTipoFerramenta();
	const atuais = await consultar('SELECT CODIGO codigo FROM itemoperacao WHERE OPERACAO = :operacao', { operacao }, { transaction });
	const existentes = new Set(atuais.map((a) => Number(a.codigo)));
	const mantidas = new Set();
	for (const e of etapas) {
		const valores = {
			operacao, sequencia: e.sequencia, descricao: e.descricao, celula: e.cod_celula_ter, recurso: e.cod_recurso,
			ferramenta: e.ferramenta || 0, tipo: e.ferramenta && e.ferramenta_tipo === 'C' ? 'C' : 'F', tempo: e.tempo_prev, setup: e.setup, lote: e.lote_padrao,
		};
		if (e.codigo && existentes.has(e.codigo) && !mantidas.has(e.codigo)) {
			mantidas.add(e.codigo);
			await executar(`UPDATE itemoperacao SET SEQUENCIA = :sequencia, DESCRICAO = :descricao, COD_CELULA_TER = :celula, CEL_TER = 'C',
				COD_RECURSO = :recurso, FERRAMENTA = :ferramenta,${comTipo ? ' FERRAMENTA_TIPO = :tipo,' : ''} TEMPO_PREV = :tempo, SETUP = :setup, LOTE_PADRAO = :lote
				WHERE CODIGO = :codigo AND OPERACAO = :operacao`, { ...valores, codigo: e.codigo }, { transaction });
		} else {
			// Valores iniciais das colunas que a tela não mostra, como o desktop grava ao incluir uma etapa
			await executar(`INSERT INTO itemoperacao (OPERACAO, SEQUENCIA, DESCRICAO, COD_CELULA_TER, CEL_TER, COD_RECURSO, FERRAMENTA,${comTipo ? ' FERRAMENTA_TIPO,' : ''} TEMPO_PREV, SETUP, LOTE_PADRAO,
				TIPO_LINHA, LINHA_PRODUCAO, TEMPO_PADRAO, SOBREPOSICAO, TEMPO_SOBRE)
				VALUES (:operacao, :sequencia, :descricao, :celula, 'C', :recurso, :ferramenta,${comTipo ? ' :tipo,' : ''} :tempo, :setup, :lote, '0', '0', '00:00:00', 'SIM', '00:00:00')`, valores, { transaction });
		}
	}
	const retirar = [...existentes].filter((c) => !mantidas.has(c));
	if (retirar.length) await executar('DELETE FROM itemoperacao WHERE OPERACAO = :operacao AND CODIGO IN (:retirar)', { operacao, retirar }, { transaction });
}

const erro422 = (res, problemas) => res.status(422).json({ message: problemas.join('; '), erros: problemas });

/** POST /operacoes — novo roteiro com as etapas (1007.02). */
module.exports.create = async function (req, res) {
	try {
		const { cabecalho: cab, etapas, problemas } = await montar(req.body || {});
		if (problemas.length) return erro422(res, problemas);

		let codigo = 0;
		await dbProducao.transaction(async (transaction) => {
			// Roteiro do grupo: COD_PRODUTO = 0 e GRUPO_ID = grupo; do produto: GRUPO_ID = 0 (sem o script, a coluna não entra)
			const sql = (await servico.temRoteiroGrupo())
				? 'INSERT INTO operacoes (COD_PRODUTO, GRUPO_ID, ROTEIRO, SETOR) VALUES (:produto, :grupo, :roteiro, :setor)'
				: 'INSERT INTO operacoes (COD_PRODUTO, ROTEIRO, SETOR) VALUES (:produto, :roteiro, :setor)';
			const [id] = await executar(sql, cab, { transaction });
			codigo = Number(id);
			await gravarEtapas(codigo, etapas, transaction);
		});

		const r = await cabecalho(codigo);
		const lista = await servico.etapasDoRoteiro(codigo);
		const depois = paraLog(r, lista);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'I', depois, rotulos: rotulos(depois), descricao: nomeRoteiro(r) });
		res.json(roteiroParaTela(r, lista, { total: 0, abertas: 0, apontamentos: 0 }, await usoNoGrupo(r)));
	} catch (erro) {
		console.error('Inclusão de roteiro:', erro);
		res.status(500).json({ message: 'Erro ao cadastrar o roteiro de produção.' });
	}
};

/** PUT /operacoes/:id — altera o cabeçalho e as etapas (1007.03). */
module.exports.update = async function (req, res) {
	try {
		const codigo = inteiro(req.params.id);
		const atual = await cabecalho(codigo);
		if (!atual) return res.status(404).json({ message: 'Roteiro de produção não encontrado.' });
		const body = req.body || {};
		const etapasAntes = await servico.etapasDoRoteiro(codigo);
		// Sem a lista de etapas, a alteração vale só para o cabeçalho
		if (!Array.isArray(body.etapas)) body.etapas = etapasAntes.map(etapaParaTela);
		const { cabecalho: cab, etapas, problemas } = await montar(body, atual);
		if (problemas.length) return erro422(res, problemas);

		const antes = paraLog(atual, etapasAntes);
		await dbProducao.transaction(async (transaction) => {
			await executar('UPDATE operacoes SET ROTEIRO = :roteiro, SETOR = :setor WHERE CODIGO = :codigo', { ...cab, codigo }, { transaction });
			await gravarEtapas(codigo, etapas, transaction);
		});

		const r = await cabecalho(codigo);
		const [lista, uso, grupoUso] = await Promise.all([servico.etapasDoRoteiro(codigo), usoEmOps(codigo), usoNoGrupo(r)]);
		const depois = paraLog(r, lista);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes, depois, rotulos: rotulos(antes, depois), descricao: nomeRoteiro(r) });
		res.json(roteiroParaTela(r, lista, uso, grupoUso));
	} catch (erro) {
		console.error('Alteração de roteiro:', erro);
		res.status(500).json({ message: 'Erro ao alterar o roteiro de produção.' });
	}
};

/**
 * DELETE /operacoes/:ids — exclui os roteiros e as etapas deles (1007.04), tudo ou nada: se algum tiver OP em aberto
 * gerada a partir dele ou apontamento nas operações geradas, nenhum é excluído (409 com a lista).
 */
/*
 * O que a exclusão faz com os produtos do grupo: para cada roteiro de grupo que hoje é o usado pelos produtos sem
 * roteiro próprio, diz se eles passam a usar outro roteiro do grupo (o padrão, se sobrar, ou o de menor número) ou
 * se ficam sem roteiro. A exclusão é permitida (só OP em aberto e apontamento bloqueiam).
 */
async function avisosDaExclusao(registros) {
	const excluidos = new Set(registros.map((x) => x.codigo));
	const avisos = [];
	for (const x of registros.filter((y) => y.r.tipo === 'G' && Number(y.r.produtos_usam) > 0)) {
		const qtd = Number(x.r.produtos_usam);
		const restantes = (await consultar('SELECT CODIGO codigo, ROTEIRO roteiro FROM operacoes WHERE COD_PRODUTO = 0 AND GRUPO_ID = :grupo ORDER BY ROTEIRO, CODIGO',
			{ grupo: Number(x.r.grupo_id) })).filter((o) => !excluidos.has(Number(o.codigo)));
		const proximo = restantes.find((o) => Number(o.roteiro) === Number(x.r.grupo_padrao)) || restantes[0];
		const produtos = `${qtd.toLocaleString('pt-BR')} produto${qtd === 1 ? '' : 's'} do grupo ${x.r.grupo_nome || x.r.grupo_id} sem roteiro próprio`;
		avisos.push(proximo
			? `${produtos} passa${qtd === 1 ? '' : 'm'} a usar o roteiro ${proximo.roteiro} do grupo`
			: `${produtos} fica${qtd === 1 ? '' : 'm'} sem roteiro (a OP desses produtos só será gerada depois de cadastrar um roteiro para eles ou para o grupo)`);
	}
	return avisos;
}

// Roteiros pedidos com os bloqueios de exclusão (OP em aberto ou apontamento)
async function prepararExclusao(param) {
	const codigos = [...new Set(String(param || '').split(',').map(inteiro).filter((c) => c > 0))];
	const registros = [];
	const bloqueios = [];
	for (const codigo of codigos) {
		const r = await cabecalho(codigo);
		if (!r) continue;
		const uso = await usoEmOps(codigo);
		const motivos = [];
		if (uso.abertas) motivos.push(`${uso.abertas.toLocaleString('pt-BR')} OP(s) em aberto`);
		if (uso.apontamentos) motivos.push(`${uso.apontamentos.toLocaleString('pt-BR')} apontamento(s) de produção`);
		if (motivos.length) bloqueios.push(`${nomeRoteiro(r)} (código ${codigo}): ${motivos.join(' e ')}`);
		registros.push({ codigo, r, etapas: await servico.etapasDoRoteiro(codigo) });
	}
	return { codigos, registros, bloqueios };
}

/** GET /operacoes/:ids/exclusao — prévia da exclusão para a confirmação da tela: bloqueios e avisos sobre os produtos do grupo. */
module.exports.previaExclusao = async function (req, res) {
	try {
		const { registros, bloqueios } = await prepararExclusao(req.params.id);
		if (!registros.length) return res.status(404).json({ message: 'Roteiro(s) de produção não encontrado(s).' });
		res.json({ bloqueios, avisos: await avisosDaExclusao(registros) });
	} catch (erro) {
		console.error('Prévia da exclusão de roteiro:', erro);
		res.status(500).json({ message: 'Erro ao conferir a exclusão do roteiro de produção.' });
	}
};

module.exports.delete = async function (req, res) {
	try {
		const { codigos, registros, bloqueios } = await prepararExclusao(req.params.id);
		if (!codigos.length) return res.status(404).json({ message: 'Roteiro de produção não encontrado.' });
		if (!registros.length) return res.status(404).json({ message: 'Roteiro(s) de produção não encontrado(s).' });
		if (bloqueios.length) {
			return res.status(409).json({
				// Texto simples (a tela mostra 409 como texto): um bloqueio por item, separados por ponto e vírgula
				message: `Nenhum roteiro foi excluído, porque já foram usados em ordens de produção: ${bloqueios.join('; ')}. `
					+ 'Desmarque esses roteiros para excluir os demais. As OPs guardam uma cópia das etapas; para mudar a forma de produzir, altere o roteiro ou cadastre outro número de roteiro para o produto ou o grupo.',
				bloqueios,
			});
		}

		const avisos = await avisosDaExclusao(registros);
		// Padrão do grupo que deixa de existir: limpa cad_pgru.ROTEIRO_PADRAO (o grupo passa a usar o de menor número).
		// O mesmo no produto (cad_prod.ROTEIRO_PADRAO): com um número que não existe, o lote de produção do desktop não acha o roteiro.
		const padroes = registros.filter((x) => x.r.tipo === 'G' && x.r.grupo_padrao !== null && Number(x.r.roteiro) === Number(x.r.grupo_padrao));
		const padroesProduto = registros.filter((x) => x.r.tipo === 'P' && Number(x.r.roteiro_padrao) > 0 && Number(x.r.roteiro) === Number(x.r.roteiro_padrao));
		await dbProducao.transaction(async (transaction) => {
			const lista = registros.map((x) => x.codigo);
			await executar('DELETE FROM itemoperacao WHERE OPERACAO IN (:lista)', { lista }, { transaction });
			await executar('DELETE FROM operacoes WHERE CODIGO IN (:lista)', { lista }, { transaction });
			for (const x of padroes) {
				await executar(`UPDATE ${P()}_publico.cad_pgru SET ROTEIRO_PADRAO = NULL WHERE CODIGO = :grupo AND ROTEIRO_PADRAO = :roteiro`,
					{ grupo: Number(x.r.grupo_id), roteiro: Number(x.r.roteiro) }, { transaction });
			}
			for (const x of padroesProduto) {
				await executar(`UPDATE ${P()}_publico.cad_prod SET ROTEIRO_PADRAO = NULL WHERE CODIGO = :produto AND ROTEIRO_PADRAO = :roteiro`,
					{ produto: Number(x.r.produto_id), roteiro: Number(x.r.roteiro) }, { transaction });
			}
		});
		for (const x of registros) {
			const antes = paraLog(x.r, x.etapas);
			await auditoria.registrar(req, { ...LOG, registroId: x.codigo, acao: 'E', antes, rotulos: rotulos(antes), descricao: nomeRoteiro(x.r) });
		}
		for (const x of padroes) {
			await auditoria.registrar(req, {
				tabela: 'cad_pgru', entidade: 'Grupo de produtos', registroId: x.r.grupo_id, acao: 'A',
				antes: { roteiro_padrao: String(x.r.roteiro) }, depois: { roteiro_padrao: '' }, rotulos: { roteiro_padrao: 'Roteiro padrão' },
				descricao: `${x.r.grupo_nome || ''} (roteiro ${x.r.roteiro} excluído)`,
			});
		}
		for (const x of padroesProduto) {
			await auditoria.registrar(req, {
				tabela: 'cad_prod', entidade: 'Produto', registroId: x.r.produto_id, acao: 'A',
				antes: { roteiro_padrao: String(x.r.roteiro) }, depois: { roteiro_padrao: '' }, rotulos: { roteiro_padrao: 'Roteiro padrão' },
				descricao: `${x.r.produto || ''} (roteiro ${x.r.roteiro} excluído)`,
			});
		}
		res.json({ message: `${registros.length === 1 ? 'Roteiro excluído' : `${registros.length} roteiros excluídos`}.${avisos.length ? ` ${avisos.join('; ')}.` : ''}`, avisos });
	} catch (erro) {
		console.error('Exclusão de roteiro:', erro);
		res.status(500).json({ message: 'Erro ao excluir o roteiro de produção.' });
	}
};

const dataIso = (v) => {
	if (!v || (v instanceof Date && Number.isNaN(v.getTime()))) return null;
	const t = v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}` : String(v);
	return t.slice(0, 10) > '1900-01-01' ? t.slice(0, 10) : null;
};

// OPs geradas a partir do roteiro (só das empresas liberadas para o usuário)
async function opsDoRoteiro(req, codigo, limit, offset) {
	const empresas = await visibilidade.condicao(req, 'pr');
	const base = `FROM producoes pr WHERE pr.CODIGO IN (SELECT op.PRODUCAO FROM operacao_producao op JOIN itemoperacao i ON i.CODIGO = op.CODIGO_OP WHERE i.OPERACAO = :codigo) ${empresas}`;
	const [[tot], linhas] = await Promise.all([
		consultar(`SELECT COUNT(*) total, SUM(pr.SITUACAO = 'A') abertas ${base}`, { codigo }),
		consultar(`SELECT pr.CODIGO codigo, pr.COD_PRODUCAO numero, pr.QUANTIDADE quantidade, pr.SITUACAO situacao, pr.URGENTE urgente, pr.INICIO inicio, pr.PREVISAO previsao, pr.TERMINO termino,
			(SELECT COUNT(*) FROM operacao_producao o2 WHERE o2.PRODUCAO = pr.CODIGO) operacoes,
			(SELECT COUNT(*) FROM operacao_producao o2 WHERE o2.PRODUCAO = pr.CODIGO AND o2.SITUACAO LIKE 'FINALIZAD%') finalizadas
			${base} ORDER BY pr.INICIO DESC, pr.CODIGO DESC LIMIT :limit OFFSET :offset`, { codigo, limit, offset }),
	]);
	return {
		total: Number(tot.total) || 0, abertas: Number(tot.abertas) || 0,
		data: linhas.map((l) => ({
			codigo: helper.verificarCodificarPk(l.codigo), numero: l.numero || String(l.codigo).padStart(7, '0'), quantidade: Number(l.quantidade) || 0,
			situacao: l.situacao === 'E' ? 'Encerrada' : 'Em aberto', aberta: l.situacao !== 'E', urgente: l.urgente === 'S',
			inicio: dataIso(l.inicio), previsao: dataIso(l.previsao), termino: dataIso(l.termino),
			operacoes: Number(l.operacoes) || 0, finalizadas: Number(l.finalizadas) || 0,
		})),
	};
}

// Produtos ativos do grupo que usam o roteiro de grupo (sem roteiro próprio), paginados
async function produtosQueUsam(r, limit, offset, busca = '') {
	if (r.tipo !== 'G' || !Number(r.produtos_usam)) return { total: 0, data: [] };
	const t = texto(busca).slice(0, 100);
	const repl = { grupo: Number(r.grupo_id), like: `%${t}%`, texto: t, numero: /^\d+$/.test(t) ? Number(t) : -1, limit, offset };
	const base = `FROM ${P()}_publico.cad_prod pu WHERE pu.GRUPO = :grupo AND ${SQL.FABRICADO('pu')}
		AND NOT EXISTS (SELECT 1 FROM operacoes op4 WHERE op4.COD_PRODUTO = pu.CODIGO)
		AND (:texto = '' OR pu.DESCRICAO LIKE :like OR pu.NUM_ORIGINAL LIKE :like OR pu.CODIGO = :numero)`;
	const [[tot], linhas] = await Promise.all([
		consultar(`SELECT COUNT(*) total ${base}`, repl),
		consultar(`SELECT pu.CODIGO codigo, TRIM(pu.DESCRICAO) descricao, NULLIF(TRIM(pu.NUM_ORIGINAL), '') referencia
			${base} ORDER BY pu.DESCRICAO LIMIT :limit OFFSET :offset`, repl),
	]);
	return {
		total: Number(tot.total) || 0,
		data: linhas.map((l) => ({ codigo: helper.verificarCodificarPk(l.codigo), descricao: l.descricao || '', referencia: l.referencia || '' })),
	};
}

/** GET /operacoes/:id/resumo — prévia da listagem: produto ou grupo, setor, etapas e as últimas OPs geradas pelo roteiro. */
module.exports.resumo = async function (req, res) {
	try {
		const codigo = inteiro(req.params.id);
		const r = await cabecalho(codigo);
		if (!r) return res.status(404).json({ message: 'Roteiro de produção não encontrado.' });
		const comGrupo = servico.grupoNaBase();
		const ehGrupo = r.tipo === 'G';
		const [etapas, ops, outros, grupoUso, produtos, doGrupo] = await Promise.all([
			servico.etapasDoRoteiro(codigo),
			opsDoRoteiro(req, codigo, 5, 0),
			ehGrupo
				? consultar('SELECT ROTEIRO roteiro FROM operacoes WHERE COD_PRODUTO = 0 AND GRUPO_ID = :grupo AND CODIGO <> :codigo ORDER BY ROTEIRO', { grupo: r.grupo_id, codigo })
				: consultar('SELECT ROTEIRO roteiro FROM operacoes WHERE COD_PRODUTO = :produto AND CODIGO <> :codigo ORDER BY ROTEIRO', { produto: r.produto_id, codigo }),
			usoNoGrupo(r),
			produtosQueUsam(r, 6, 0),
			// Roteiro de produto: o grupo do produto também tem roteiro (não usado por este produto, que tem roteiro próprio)
			!ehGrupo && comGrupo && Number(r.produto_grupo_id)
				? consultar('SELECT ROTEIRO roteiro FROM operacoes WHERE COD_PRODUTO = 0 AND GRUPO_ID = :grupo ORDER BY ROTEIRO', { grupo: Number(r.produto_grupo_id) })
				: [],
		]);
		const dados = roteiroParaTela(r, etapas, { total: ops.total, abertas: ops.abertas }, grupoUso);
		res.json({
			...dados, ultimas_ops: ops.data, outros_roteiros: outros.map((o) => Number(o.roteiro)),
			produtos_que_usam: produtos, roteiros_do_grupo_do_produto: doGrupo.map((o) => Number(o.roteiro)),
		});
	} catch (erro) {
		console.error('Resumo do roteiro:', erro);
		res.status(500).json({ message: 'Erro ao montar o resumo do roteiro.' });
	}
};

/** GET /operacoes/:id/produtos — produtos que usam o roteiro de grupo (sem roteiro próprio), paginados ("Mais ações"). */
module.exports.produtos = async function (req, res) {
	try {
		const r = await cabecalho(inteiro(req.params.id));
		if (!r) return res.status(404).json({ message: 'Roteiro de produção não encontrado.' });
		const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
		const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
		const lista = await produtosQueUsam(r, limit, offset, req.query.texto);
		res.json({ ...lista, tipo: r.tipo, grupo: r.grupo_nome || '', produtos_grupo: await usoNoGrupo(r), padrao: ehPadrao(r) });
	} catch (erro) {
		console.error('Produtos do roteiro de grupo:', erro);
		res.status(500).json({ message: 'Erro ao consultar os produtos que usam o roteiro.' });
	}
};

/** GET /operacoes/:id/ordens — OPs geradas a partir do roteiro, paginadas ("Mais ações"). */
module.exports.ordens = async function (req, res) {
	try {
		const codigo = inteiro(req.params.id);
		const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
		const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
		res.json(await opsDoRoteiro(req, codigo, limit, offset));
	} catch (erro) {
		console.error('OPs do roteiro:', erro);
		res.status(500).json({ message: 'Erro ao consultar as ordens de produção do roteiro.' });
	}
};

/*
 * GET /operacoes/buscas/:tipo — listas dos modais de busca do formulário (texto, offset, limit, total):
 * setores (ativos), celulas, recursos, ferramentas e roteiros (para copiar as etapas).
 */
const BUSCAS = {
	conjuntos: async () => ({
		sql: `FROM conjunto cj WHERE (:texto = '' OR cj.DESCRICAO LIKE :like OR cj.REF_CONJUNTO LIKE :like OR cj.CODIGO = :numero)${await servico.soAtivos('conjunto', 'cj')}`,
		campos: "cj.CODIGO codigo, TRIM(cj.DESCRICAO) nome, TRIM(cj.REF_CONJUNTO) referencia, (SELECT COUNT(*) FROM itemconjunto ic WHERE ic.CONJUNTO = cj.CODIGO) itens, 'C' tipo_item", ordem: 'cj.DESCRICAO',
	}),
	setores: () => ({
		sql: `FROM ${P()}_principal.setores s WHERE s.ATIVO = 'S' AND (:texto = '' OR s.NOME LIKE :like OR s.CODIGO = :numero)`,
		campos: 's.CODIGO codigo, TRIM(s.NOME) nome, s.FILIAL filial', ordem: 's.NOME',
	}),
	celulas: async () => ({
		sql: `FROM celulas_trab c WHERE (:texto = '' OR c.NOME LIKE :like OR c.CODIGO = :numero)${await servico.soAtivos('celulas_trab', 'c')}`,
		campos: "c.CODIGO codigo, TRIM(c.NOME) nome, c.TIPO tipo, c.INFORMAR_PERDA informar_perda, (SELECT COUNT(*) FROM maquinas m WHERE m.CELULA_TRAB = c.CODIGO) maquinas", ordem: 'c.NOME',
	}),
	recursos: async () => ({
		sql: `FROM recursos r WHERE (:texto = '' OR r.NOME LIKE :like OR r.CODIGO = :numero)${await servico.soAtivos('recursos', 'r')}`,
		campos: "r.CODIGO codigo, TRIM(r.NOME) nome, r.TIPO tipo, (SELECT TRIM(m.DESCRICAO) FROM maquinas m WHERE m.CODIGO = r.COD_TIPO AND r.TIPO = 'M') maquina", ordem: 'r.NOME',
	}),
	ferramentas: async () => ({
		sql: `FROM ferramentas f LEFT JOIN ${P()}_publico.cad_prod p ON p.CODIGO = f.PRODUTO WHERE (:texto = '' OR p.DESCRICAO LIKE :like OR f.REFERENCIA LIKE :like OR f.CODIGO = :numero)${await servico.soAtivos('ferramentas', 'f')}`,
		campos: "f.CODIGO codigo, TRIM(COALESCE(p.DESCRICAO, CONCAT('Ferramenta ', f.CODIGO))) nome, TRIM(f.REFERENCIA) referencia, f.VIDA_UTIL vida_util, f.TIPO_VIDA tipo_vida, f.QUANTIDADE quantidade, 'F' tipo_item", ordem: '2',
	}),
	// Roteiros de produto e de grupo (para copiar as etapas)
	roteiros: async () => {
		const comGrupo = await servico.temRoteiroGrupo();
		const grupo = comGrupo ? ` LEFT JOIN ${P()}_publico.cad_pgru g ON g.CODIGO = o.GRUPO_ID AND o.COD_PRODUTO = 0` : '';
		return {
			sql: `FROM operacoes o LEFT JOIN ${P()}_publico.cad_prod p ON p.CODIGO = o.COD_PRODUTO AND o.COD_PRODUTO > 0${grupo}
				WHERE (:texto = '' OR p.DESCRICAO LIKE :like OR p.NUM_ORIGINAL LIKE :like OR o.COD_PRODUTO = :numero${comGrupo ? ' OR g.NOME LIKE :like' : ''})`,
			campos: `o.CODIGO codigo, o.ROTEIRO roteiro, o.COD_PRODUTO produto_id, TRIM(p.DESCRICAO) produto, TRIM(p.NUM_ORIGINAL) referencia,
				${comGrupo ? "IF(o.COD_PRODUTO = 0 AND o.GRUPO_ID > 0, 'G', 'P') tipo, TRIM(g.NOME) grupo" : "'P' tipo, NULL grupo"},
				(SELECT COUNT(*) FROM itemoperacao i WHERE i.OPERACAO = o.CODIGO) etapas, (SELECT TRIM(s.NOME) FROM ${P()}_principal.setores s WHERE s.CODIGO = o.SETOR) setor`,
			ordem: `${comGrupo ? 'COALESCE(p.DESCRICAO, g.NOME)' : 'p.DESCRICAO'}, o.ROTEIRO`,
		};
	},
	// Grupos de produtos do "Roteiro para: Grupo" (só os ativos; todos=1 traz os inativos, para o filtro da listagem)
	grupos: async (q) => ({
		sql: `FROM ${P()}_publico.cad_pgru g WHERE (:texto = '' OR g.NOME LIKE :like OR g.NOME_REDUZIDO LIKE :like OR g.CODIGO = :numero)${q.todos === '1' ? '' : " AND COALESCE(g.ATIVO, 'S') <> 'N'"}`,
		campos: `g.CODIGO codigo, TRIM(g.NOME) nome, NULLIF(TRIM(g.NOME_REDUZIDO), '') nome_reduzido, g.ATIVO ativo,
			(SELECT COUNT(*) FROM ${P()}_publico.cad_prod pg WHERE pg.GRUPO = g.CODIGO AND COALESCE(pg.ATIVO, 'S') <> 'N') produtos,
			${(await servico.temRoteiroGrupo()) ? '(SELECT COUNT(*) FROM operacoes og WHERE og.COD_PRODUTO = 0 AND og.GRUPO_ID = g.CODIGO)' : '0'} roteiros`,
		ordem: 'g.NOME',
	}),
};

module.exports.buscas = async function (req, res) {
	try {
		// Ferramenta da etapa: tipo=C troca a lista pelos conjuntos (o desktop aceita os dois no mesmo campo)
		const nome = req.params.tipo === 'ferramentas' && String(req.query.tipo || '').toUpperCase() === 'C' ? 'conjuntos' : req.params.tipo;
		const tipo = BUSCAS[nome];
		if (!tipo) return res.status(404).json({ message: 'Busca desconhecida.' });
		const { sql, campos, ordem } = await tipo(req.query);
		const t = texto(req.query.texto).slice(0, 100);
		const repl = { texto: t, like: `%${t}%`, numero: /^\d+$/.test(t) ? Number(t) : -1 };
		const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);
		const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
		const [[tot], linhas] = await Promise.all([
			consultar(`SELECT COUNT(*) total ${sql}`, repl),
			consultar(`SELECT ${campos} ${sql} ORDER BY ${ordem} LIMIT ${limit} OFFSET ${offset}`, repl),
		]);
		res.json({ total: Number(tot.total) || 0, data: linhas });
	} catch (erro) {
		console.error('Busca do roteiro:', erro);
		res.status(500).json({ message: 'Erro ao buscar.' });
	}
};

/*
 * Roteiro gravado pelo importador de estrutura (services/ppcp/importacao_estrutura.js): substitui as etapas do
 * roteiro PRÓPRIO do produto (padrão do produto ou o de menor número); sem roteiro próprio, cria o roteiro 1 do produto
 * no setor do produto acabado do PPCP (parâmetros do sistema), senão no primeiro setor ativo — mesmo que o grupo do
 * produto tenha roteiro: o roteiro do grupo nunca é alterado a partir de um produto.
 * etapas já conferidas: [{ codigo (0 = nova), descricao, celula, recurso, tempo: 'hh:mm:ss' }]. Grava na transação do
 * importador e devolve o registro da auditoria, para ser gravado depois do commit.
 */
async function salvarRoteiroImportado(produtoId, etapas, transaction) {
	if (!etapas.length) return null;
	const produto = Number(produtoId);
	const atual = await servico.roteiroProprio(produto, { transaction });
	let codigo = atual ? Number(atual.codigo) : 0;
	const antes = codigo ? paraLog(await cabecalho(codigo, { transaction }), await servico.etapasDoRoteiro(codigo, { transaction })) : null;
	if (!codigo) {
		const [par] = await consultar(`SELECT SETOR_PRODUTO_ACABADO_PCP_ID s FROM ${P()}_principal.parametros LIMIT 1`, {}, { transaction });
		const [primeiro] = await consultar(`SELECT MIN(CODIGO) s FROM ${P()}_principal.setores WHERE ATIVO = 'S'`, {}, { transaction });
		const setor = Number(par && par.s) || Number(primeiro && primeiro.s) || 1;
		const [id] = await executar('INSERT INTO operacoes (COD_PRODUTO, ROTEIRO, SETOR) VALUES (:produto, 1, :setor)', { produto, setor }, { transaction });
		codigo = Number(id);
	}
	const gravadas = new Map((await servico.etapasDoRoteiro(codigo, { transaction })).map((e) => [Number(e.codigo), e]));
	await gravarEtapas(codigo, etapas.map((e, i) => {
		// A etapa que continua mantém o que a planilha não traz: ferramenta, setup e lote padrão
		const g = gravadas.get(Number(e.codigo)) || {};
		return {
			codigo: Number(e.codigo) || 0, sequencia: i + 1, descricao: e.descricao, cod_celula_ter: e.celula, cod_recurso: e.recurso,
			ferramenta: g.ferramenta || 0, ferramenta_tipo: g.ferramenta_tipo, tempo_prev: e.tempo, setup: g.setup || '00:00:00', lote_padrao: g.lote_padrao || 0,
		};
	}), transaction);
	const r = await cabecalho(codigo, { transaction });
	const depois = paraLog(r, await servico.etapasDoRoteiro(codigo, { transaction }));
	return { ...LOG, registroId: codigo, acao: antes ? 'A' : 'I', antes, depois, rotulos: rotulos(antes, depois), descricao: `${nomeRoteiro(r)} (importador de estrutura)` };
}
module.exports.salvarRoteiroImportado = salvarRoteiroImportado;

/*
 * Etapa avulsa (rotas /itemoperacao, mantidas para integrações): grava pelo mesmo caminho do formulário, com as
 * mesmas validações (422) e o log do roteiro. acao: 'incluir' | 'alterar' | 'excluir'.
 */
module.exports.gravarEtapaAvulsa = async function (req, res, acao) {
	try {
		const body = req.body || {};
		let operacao = inteiro(body.operacao || '');
		let etapaId = 0;
		if (acao !== 'incluir') {
			etapaId = inteiro(String(req.params.id || '').split(',')[0]);
			const [e] = await consultar('SELECT OPERACAO operacao FROM itemoperacao WHERE CODIGO = :codigo', { codigo: etapaId });
			if (!e || !e.operacao) return res.status(404).json({ message: 'Etapa de roteiro não encontrada.' });
			operacao = Number(e.operacao);
		}
		const atual = await cabecalho(operacao);
		if (!atual) return res.status(422).json({ message: 'Informe um roteiro de produção existente (operacao).' });
		const etapas = (await servico.etapasDoRoteiro(operacao)).map(etapaParaTela);
		const campos = ['descricao', 'cod_celula_ter', 'cod_recurso', 'ferramenta', 'ferramenta_tipo', 'tempo_prev', 'setup', 'lote_padrao'];
		const informado = Object.fromEntries(campos.filter((c) => body[c] !== undefined).map((c) => [c, body[c]]));
		let lista;
		if (acao === 'incluir') lista = [...etapas, { tempo_prev: '00:00:00', setup: '00:00:00', lote_padrao: 0, ...informado }];
		else if (acao === 'alterar') lista = etapas.map((e) => (inteiro(e.codigo) === etapaId ? { ...e, ...informado } : e));
		else lista = etapas.filter((e) => inteiro(e.codigo) !== etapaId);
		req.params.id = String(operacao);
		req.body = { etapas: lista };
		return module.exports.update(req, res);
	} catch (erro) {
		console.error('Etapa de roteiro:', erro);
		res.status(500).json({ message: 'Erro ao gravar a etapa do roteiro.' });
	}
};

/*
 * POST /operacoes/:id/padrao — marca o roteiro como padrão do produto (cad_prod.ROTEIRO_PADRAO = número do roteiro),
 * o roteiro usado ao gerar a OP quando nenhum outro é escolhido (e pelo lote de produção do desktop). No roteiro de
 * grupo, marca o padrão do grupo (cad_pgru.ROTEIRO_PADRAO), usado pelos produtos do grupo sem roteiro próprio.
 * Permissão 1007.03 na rota; o log fica no produto (cad_prod) ou no grupo (cad_pgru).
 */
module.exports.marcarPadrao = async function (req, res) {
	try {
		const codigo = inteiro(req.params.id);
		const r = await cabecalho(codigo);
		if (!r) return res.status(404).json({ message: 'Roteiro de produção não encontrado.' });
		if (r.tipo === 'G') {
			const antesGrupo = r.grupo_padrao === null || r.grupo_padrao === undefined ? '' : String(r.grupo_padrao);
			if (antesGrupo === String(r.roteiro)) return res.json({ message: 'Este já é o roteiro padrão do grupo.', roteiro: Number(r.roteiro) });
			await executar(`UPDATE ${P()}_publico.cad_pgru SET ROTEIRO_PADRAO = :roteiro WHERE CODIGO = :grupo`, { roteiro: Number(r.roteiro), grupo: Number(r.grupo_id) });
			await auditoria.registrar(req, {
				tabela: 'cad_pgru', entidade: 'Grupo de produtos', registroId: r.grupo_id, acao: 'A',
				antes: { roteiro_padrao: antesGrupo }, depois: { roteiro_padrao: String(r.roteiro) }, rotulos: { roteiro_padrao: 'Roteiro padrão' }, descricao: r.grupo_nome || '',
			});
			return res.json({ message: `Roteiro ${r.roteiro} marcado como padrão do grupo ${r.grupo_nome || ''}.`.replace(' .', '.'), roteiro: Number(r.roteiro) });
		}
		if (!(await servico.temColuna(`${P()}_publico.cad_prod`, 'ROTEIRO_PADRAO'))) {
			return res.status(422).json({ message: 'Esta base não tem o campo de roteiro padrão no cadastro de produtos.' });
		}
		const antes = r.roteiro_padrao === null || r.roteiro_padrao === undefined ? '' : String(r.roteiro_padrao);
		if (antes === String(r.roteiro)) return res.json({ message: 'Este já é o roteiro padrão do produto.', roteiro: Number(r.roteiro) });
		await executar(`UPDATE ${P()}_publico.cad_prod SET ROTEIRO_PADRAO = :roteiro WHERE CODIGO = :produto`, { roteiro: Number(r.roteiro), produto: Number(r.produto_id) });
		await auditoria.registrar(req, {
			tabela: 'cad_prod', entidade: 'Produto', registroId: r.produto_id, acao: 'A',
			antes: { roteiro_padrao: antes }, depois: { roteiro_padrao: String(r.roteiro) }, rotulos: { roteiro_padrao: 'Roteiro padrão' }, descricao: r.produto || '',
		});
		res.json({ message: `Roteiro ${r.roteiro} marcado como padrão do produto.`, roteiro: Number(r.roteiro) });
	} catch (erro) {
		console.error('Roteiro padrão:', erro);
		res.status(500).json({ message: 'Erro ao marcar o roteiro padrão.' });
	}
};

/*
 * POST /prod_engenharia/celula_item { itemoperacaoId, cod_celula_ter } — troca a célula de uma etapa DO ROTEIRO, com a
 * validação e o log do roteiro. O Gerador de OPs não usa mais esta rota: como no desktop (CadProducao.pas), a célula
 * escolhida ao gerar vale só para a operação da OP (operacao_producao), não para o roteiro.
 */
module.exports.trocarCelulaEtapa = async function (req, res) {
	const body = req.body || {};
	req.params.id = String(body.itemoperacaoId || '');
	req.body = { cod_celula_ter: body.cod_celula_ter };
	if (!inteiro(req.params.id)) return res.status(422).json({ message: 'Informe a etapa do roteiro (itemoperacaoId).' });
	return module.exports.gravarEtapaAvulsa(req, res, 'alterar');
};
