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
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements, opcoes = {}) => dbProducao.query(sql, { replacements, type: QueryTypes.SELECT, ...opcoes });
const executar = (sql, replacements, opcoes = {}) => dbProducao.query(sql, { replacements, ...opcoes });

const MAX_ETAPAS = 200;
const MAX_HORAS = 999;

// Auditoria (xlog.log_alteracao): nomes como aparecem na tela; as etapas entram como "Etapa 1", "Etapa 2"...
const LOG = { tabela: 'operacoes', entidade: 'Roteiro de produção' };
const ROTULOS = { produto: 'Produto', roteiro: 'Número do roteiro', setor: 'Setor de estoque' };

const ORDENACOES = {
	produto: 'p.DESCRICAO', roteiro: 'o.ROTEIRO', setor: 's.NOME', etapas: 'e.etapas', tempo_total: 'e.tempo', setup_total: 'e.setup', codigo: 'o.CODIGO',
};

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

/** Base da listagem: cabeçalho, produto, setor e o resumo das etapas de cada roteiro. */
function selectBase(extras = '') {
	return `
		SELECT o.CODIGO codigo, o.COD_PRODUTO produto_id, o.ROTEIRO roteiro, o.SETOR setor_id,
		       TRIM(p.DESCRICAO) produto, TRIM(p.NUM_ORIGINAL) referencia, p.ATIVO produto_ativo, p.ROTEIRO_PADRAO roteiro_padrao,
		       TRIM(s.NOME) setor, COALESCE(e.etapas, 0) etapas, COALESCE(e.tempo, 0) tempo_seg, COALESCE(e.setup, 0) setup_seg, e.celulas${extras}
		  FROM operacoes o
		  LEFT JOIN ${P()}_publico.cad_prod p ON p.CODIGO = o.COD_PRODUTO
		  LEFT JOIN ${P()}_principal.setores s ON s.CODIGO = o.SETOR
		  LEFT JOIN (
		        SELECT i.OPERACAO, COUNT(*) etapas, SUM(${servico.segundosSql('i.TEMPO_PREV')}) tempo, SUM(${servico.segundosSql('i.SETUP')}) setup,
		               GROUP_CONCAT(c.NOME ORDER BY i.SEQUENCIA, i.CODIGO SEPARATOR '||') celulas
		          FROM itemoperacao i LEFT JOIN celulas_trab c ON c.CODIGO = i.COD_CELULA_TER
		         WHERE i.OPERACAO IS NOT NULL
		         GROUP BY i.OPERACAO) e ON e.OPERACAO = o.CODIGO`;
}

// Linha da listagem como a tela recebe
function paraLista(l) {
	const celulas = [...new Set(String(l.celulas || '').split('||').map((c) => c.trim()).filter(Boolean))];
	const padrao = Number(l.roteiro) === (Number(l.roteiro_padrao) || 1);
	const extras = Object.fromEntries(Object.entries(l).filter(([k]) => k.startsWith('col_')));
	return {
		codigo: helper.verificarCodificarPk(l.codigo), roteiro: Number(l.roteiro) || 0, roteiro_padrao: padrao,
		produto_id: helper.verificarCodificarPk(l.produto_id), produto: l.produto || '', referencia: l.referencia || '', produto_ativo: l.produto_ativo !== 'N',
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
		await servico.temTipoFerramenta(); // catálogo do filtro/colunas usa a coluna FERRAMENTA_TIPO quando existe
		const where = ['1 = 1'];
		const repl = {};

		const busca = texto(q.texto);
		if (busca) {
			repl.busca = `%${busca}%`;
			const partes = ['p.DESCRICAO LIKE :busca', 'p.NUM_ORIGINAL LIKE :busca', 'EXISTS (SELECT 1 FROM itemoperacao bi WHERE bi.OPERACAO = o.CODIGO AND bi.DESCRICAO LIKE :busca)'];
			if (/^\d+$/.test(busca)) {
				repl.numero = Number(busca);
				partes.push('o.COD_PRODUTO = :numero', 'o.CODIGO = :numero');
			}
			where.push(`(${partes.join(' OR ')})`);
		}
		const produto = inteiro(q.produto_id || q.cod_produto || '');
		if (produto) { where.push('o.COD_PRODUTO = :produto'); repl.produto = produto; }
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

		let ordem = 'p.DESCRICAO ASC, o.ROTEIRO ASC';
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
			const extra = pedida && colunasGrid.ordemDa(catalogo, escolhidas, pedida.campo);
			if (pedida && ORDENACOES[pedida.campo]) ordem = `${ORDENACOES[pedida.campo]} ${direcao}, p.DESCRICAO ASC, o.ROTEIRO ASC`;
			else if (extra) ordem = `${extra} ${direcao}, p.DESCRICAO ASC, o.ROTEIRO ASC`;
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

// Cabeçalho do roteiro com os nomes do produto e do setor
async function cabecalho(codigo, opcoes = {}) {
	const [r] = await consultar(`
		SELECT o.CODIGO codigo, o.COD_PRODUTO produto_id, o.ROTEIRO roteiro, o.SETOR setor_id,
		       TRIM(p.DESCRICAO) produto, TRIM(p.NUM_ORIGINAL) referencia, p.ATIVO produto_ativo, p.ROTEIRO_PADRAO roteiro_padrao, TRIM(s.NOME) setor
		  FROM operacoes o
		  LEFT JOIN ${P()}_publico.cad_prod p ON p.CODIGO = o.COD_PRODUTO
		  LEFT JOIN ${P()}_principal.setores s ON s.CODIGO = o.SETOR
		 WHERE o.CODIGO = :codigo`, { codigo }, opcoes);
	return r || null;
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

function roteiroParaTela(r, etapas, uso) {
	const lista = etapas.map(etapaParaTela);
	return {
		codigo: helper.verificarCodificarPk(r.codigo), roteiro: Number(r.roteiro) || 0,
		roteiro_padrao: Number(r.roteiro) === (Number(r.roteiro_padrao) || 1),
		produto_id: helper.verificarCodificarPk(r.produto_id),
		produto: { codigo: helper.verificarCodificarPk(r.produto_id), descricao: r.produto || '', referencia: r.referencia || '', ativo: r.produto_ativo !== 'N' },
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
	const log = {
		produto: `${r.produto || 'Produto'} (${r.produto_id})`, roteiro: String(r.roteiro),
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
		const [etapas, uso] = await Promise.all([servico.etapasDoRoteiro(codigo), usoEmOps(codigo)]);
		res.json(roteiroParaTela(r, etapas, uso));
	} catch (erro) {
		console.error('Roteiro de produção:', erro);
		res.status(500).json({ message: 'Erro ao consultar o roteiro de produção.' });
	}
};

/** GET /operacoes/proximo?produto_id= — número sugerido para o novo roteiro do produto e os roteiros que ele já tem. */
module.exports.proximo = async function (req, res) {
	try {
		const produto = inteiro(req.query.produto_id || '');
		const roteiros = produto ? await consultar('SELECT CODIGO codigo, ROTEIRO roteiro FROM operacoes WHERE COD_PRODUTO = :produto ORDER BY ROTEIRO', { produto }) : [];
		const maior = roteiros.reduce((m, r) => Math.max(m, Number(r.roteiro) || 0), 0);
		res.json({ roteiro: maior + 1, roteiros: roteiros.map((r) => ({ codigo: helper.verificarCodificarPk(r.codigo), roteiro: Number(r.roteiro) })) });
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
 * atual: cabeçalho gravado (alteração) — o produto não muda; setor inativo já gravado continua aceito.
 */
async function montar(body, atual = null) {
	const problemas = [];
	const cab = {};

	if (atual) cab.produto = Number(atual.produto_id);
	else {
		cab.produto = inteiro(body.produto_id ?? body.cod_produto ?? '');
		if (!cab.produto) problemas.push('Informe o produto');
		else if (!(await existe(`SELECT CODIGO FROM ${P()}_publico.cad_prod WHERE CODIGO = :codigo`, cab.produto))) problemas.push('Produto não encontrado');
	}

	const numero = body.roteiro === undefined && atual ? Number(atual.roteiro) : Number(body.roteiro);
	if (!Number.isInteger(numero) || numero < 1 || numero > 9999) problemas.push('Número do roteiro inválido (de 1 a 9999)');
	else {
		cab.roteiro = numero;
		if (cab.produto) {
			const [dup] = await consultar('SELECT CODIGO codigo FROM operacoes WHERE COD_PRODUTO = :produto AND ROTEIRO = :roteiro AND CODIGO <> :atual LIMIT 1',
				{ produto: cab.produto, roteiro: numero, atual: atual ? Number(atual.codigo) : 0 });
			if (dup) problemas.push(`O produto já tem o roteiro ${numero} (código ${dup.codigo}); escolha outro número`);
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
			const [id] = await executar('INSERT INTO operacoes (COD_PRODUTO, ROTEIRO, SETOR) VALUES (:produto, :roteiro, :setor)', cab, { transaction });
			codigo = Number(id);
			await gravarEtapas(codigo, etapas, transaction);
		});

		const r = await cabecalho(codigo);
		const lista = await servico.etapasDoRoteiro(codigo);
		const depois = paraLog(r, lista);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'I', depois, rotulos: rotulos(depois), descricao: `${r.produto || ''} - roteiro ${r.roteiro}` });
		res.json(roteiroParaTela(r, lista, { total: 0, abertas: 0, apontamentos: 0 }));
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
		const [lista, uso] = await Promise.all([servico.etapasDoRoteiro(codigo), usoEmOps(codigo)]);
		const depois = paraLog(r, lista);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes, depois, rotulos: rotulos(antes, depois), descricao: `${r.produto || ''} - roteiro ${r.roteiro}` });
		res.json(roteiroParaTela(r, lista, uso));
	} catch (erro) {
		console.error('Alteração de roteiro:', erro);
		res.status(500).json({ message: 'Erro ao alterar o roteiro de produção.' });
	}
};

/**
 * DELETE /operacoes/:ids — exclui os roteiros e as etapas deles (1007.04), tudo ou nada: se algum tiver OP em aberto
 * gerada a partir dele ou apontamento nas operações geradas, nenhum é excluído (409 com a lista).
 */
module.exports.delete = async function (req, res) {
	try {
		const codigos = [...new Set(String(req.params.id || '').split(',').map(inteiro).filter((c) => c > 0))];
		if (!codigos.length) return res.status(404).json({ message: 'Roteiro de produção não encontrado.' });

		const registros = [];
		const bloqueios = [];
		for (const codigo of codigos) {
			const r = await cabecalho(codigo);
			if (!r) continue;
			const uso = await usoEmOps(codigo);
			const motivos = [];
			if (uso.abertas) motivos.push(`${uso.abertas.toLocaleString('pt-BR')} OP(s) em aberto`);
			if (uso.apontamentos) motivos.push(`${uso.apontamentos.toLocaleString('pt-BR')} apontamento(s) de produção`);
			if (motivos.length) bloqueios.push(`${r.produto || `Produto ${r.produto_id}`} - roteiro ${r.roteiro} (código ${codigo}): ${motivos.join(' e ')}`);
			registros.push({ codigo, r, etapas: await servico.etapasDoRoteiro(codigo) });
		}
		if (!registros.length) return res.status(404).json({ message: 'Roteiro(s) de produção não encontrado(s).' });
		if (bloqueios.length) {
			return res.status(409).json({
				// Texto simples (a tela mostra 409 como texto): um bloqueio por item, separados por ponto e vírgula
				message: `Nenhum roteiro foi excluído, porque já foram usados em ordens de produção: ${bloqueios.join('; ')}. `
					+ 'Desmarque esses roteiros para excluir os demais. As OPs guardam uma cópia das etapas; para mudar a forma de produzir, altere o roteiro ou cadastre outro número de roteiro para o produto.',
				bloqueios,
			});
		}

		await dbProducao.transaction(async (transaction) => {
			const lista = registros.map((x) => x.codigo);
			await executar('DELETE FROM itemoperacao WHERE OPERACAO IN (:lista)', { lista }, { transaction });
			await executar('DELETE FROM operacoes WHERE CODIGO IN (:lista)', { lista }, { transaction });
		});
		for (const x of registros) {
			const antes = paraLog(x.r, x.etapas);
			await auditoria.registrar(req, { ...LOG, registroId: x.codigo, acao: 'E', antes, rotulos: rotulos(antes), descricao: `${x.r.produto || ''} - roteiro ${x.r.roteiro}` });
		}
		res.json({ message: `${registros.length === 1 ? 'Roteiro excluído' : `${registros.length} roteiros excluídos`}.` });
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

/** GET /operacoes/:id/resumo — prévia da listagem: produto, setor, etapas e as últimas OPs geradas pelo roteiro. */
module.exports.resumo = async function (req, res) {
	try {
		const codigo = inteiro(req.params.id);
		const r = await cabecalho(codigo);
		if (!r) return res.status(404).json({ message: 'Roteiro de produção não encontrado.' });
		const [etapas, ops, outros] = await Promise.all([
			servico.etapasDoRoteiro(codigo),
			opsDoRoteiro(req, codigo, 5, 0),
			consultar('SELECT ROTEIRO roteiro FROM operacoes WHERE COD_PRODUTO = :produto AND CODIGO <> :codigo ORDER BY ROTEIRO', { produto: r.produto_id, codigo }),
		]);
		const dados = roteiroParaTela(r, etapas, { total: ops.total, abertas: ops.abertas });
		res.json({ ...dados, ultimas_ops: ops.data, outros_roteiros: outros.map((o) => Number(o.roteiro)) });
	} catch (erro) {
		console.error('Resumo do roteiro:', erro);
		res.status(500).json({ message: 'Erro ao montar o resumo do roteiro.' });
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
	roteiros: () => ({
		sql: `FROM operacoes o LEFT JOIN ${P()}_publico.cad_prod p ON p.CODIGO = o.COD_PRODUTO WHERE (:texto = '' OR p.DESCRICAO LIKE :like OR p.NUM_ORIGINAL LIKE :like OR o.COD_PRODUTO = :numero)`,
		campos: `o.CODIGO codigo, o.ROTEIRO roteiro, o.COD_PRODUTO produto_id, TRIM(p.DESCRICAO) produto, TRIM(p.NUM_ORIGINAL) referencia,
			(SELECT COUNT(*) FROM itemoperacao i WHERE i.OPERACAO = o.CODIGO) etapas, (SELECT TRIM(s.NOME) FROM ${P()}_principal.setores s WHERE s.CODIGO = o.SETOR) setor`,
		ordem: 'p.DESCRICAO, o.ROTEIRO',
	}),
};

module.exports.buscas = async function (req, res) {
	try {
		// Ferramenta da etapa: tipo=C troca a lista pelos conjuntos (o desktop aceita os dois no mesmo campo)
		const nome = req.params.tipo === 'ferramentas' && String(req.query.tipo || '').toUpperCase() === 'C' ? 'conjuntos' : req.params.tipo;
		const tipo = BUSCAS[nome];
		if (!tipo) return res.status(404).json({ message: 'Busca desconhecida.' });
		const { sql, campos, ordem } = await tipo();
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
 * Roteiro gravado pelo importador de estrutura (controllers/auxiliares/import_estrutura.js): substitui as etapas do
 * roteiro que vale para o produto (padrão do produto ou o de menor número); sem roteiro, cria o roteiro 1 no setor
 * do produto acabado do PPCP (parâmetros do sistema), senão no primeiro setor ativo. Fica no log como alteração/inclusão.
 * etapas: [{ name: "12 - Corte", cod_celula_ter }] ou ["12 - Corte"] (o número antes do hífen é a célula).
 */
async function salvarRoteiroEItens(produtoId, etapas, req = null) {
	if (!Array.isArray(etapas) || !etapas.length) return;
	const lista = [];
	for (const etapa of etapas) {
		if (!etapa) continue;
		let descricao = typeof etapa === 'object' ? texto(etapa.name) : texto(etapa);
		let celula = typeof etapa === 'object' ? (parseInt(etapa.cod_celula_ter, 10) || 1) : 1;
		const m = /^([0-9]+)\s*-\s*(.*)$/.exec(descricao);
		if (m) { celula = parseInt(m[1], 10) || celula; descricao = m[2].trim(); }
		if (descricao) lista.push({ descricao: descricao.slice(0, 100), celula });
	}
	if (!lista.length) return;

	const produto = Number(produtoId);
	const atual = await servico.roteiroDoProduto(produto);
	let codigo = atual ? Number(atual.codigo) : 0;
	const cabAntes = codigo ? await cabecalho(codigo) : null;
	const etapasAntes = codigo ? await servico.etapasDoRoteiro(codigo) : [];
	const [recurso] = await consultar('SELECT MIN(CODIGO) codigo FROM recursos');
	await dbProducao.transaction(async (transaction) => {
		if (!codigo) {
			const [par] = await consultar(`SELECT SETOR_PRODUTO_ACABADO_PCP_ID s FROM ${P()}_principal.parametros LIMIT 1`, {}, { transaction });
			const [primeiro] = await consultar(`SELECT MIN(CODIGO) s FROM ${P()}_principal.setores WHERE ATIVO = 'S'`, {}, { transaction });
			const setor = Number(par && par.s) || Number(primeiro && primeiro.s) || 1;
			const [id] = await executar('INSERT INTO operacoes (COD_PRODUTO, ROTEIRO, SETOR) VALUES (:produto, 1, :setor)', { produto, setor }, { transaction });
			codigo = Number(id);
		}
		await executar('DELETE FROM itemoperacao WHERE OPERACAO = :codigo', { codigo }, { transaction });
		await gravarEtapas(codigo, lista.map((e, i) => ({
			sequencia: i + 1, descricao: e.descricao, cod_celula_ter: e.celula, cod_recurso: Number(recurso && recurso.codigo) || 1,
			ferramenta: 0, tempo_prev: '00:01:00', setup: '00:00:00', lote_padrao: 0,
		})), transaction);
	});
	if (req) {
		const r = await cabecalho(codigo);
		const depois = paraLog(r, await servico.etapasDoRoteiro(codigo));
		const antes = cabAntes ? paraLog(cabAntes, etapasAntes) : null;
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: antes ? 'A' : 'I', antes, depois, rotulos: rotulos(antes, depois), descricao: `${r.produto || ''} - roteiro ${r.roteiro} (importador de estrutura)` });
	}
}
module.exports.salvarRoteiroEItens = salvarRoteiroEItens;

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
 * o roteiro usado ao gerar a OP quando nenhum outro é escolhido (e pelo lote de produção do desktop). Permissão 1007.03
 * na rota; o log fica no produto (tabela cad_prod).
 */
module.exports.marcarPadrao = async function (req, res) {
	try {
		const codigo = inteiro(req.params.id);
		const r = await cabecalho(codigo);
		if (!r) return res.status(404).json({ message: 'Roteiro de produção não encontrado.' });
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
