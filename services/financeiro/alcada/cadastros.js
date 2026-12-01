const b = require('../baixa/banco');
const { ErroAlcada, agoraTexto } = require('./motor');

/*
 * Cadastros da alçada (Financeiro > Cadastros > Alçadas de aprovação, permissão 1021): níveis, regras, aprovadores,
 * substitutos e motivos de reprovação. Tabelas em ${prefixo}_financeiro (scripts_banco/script_alcadas_pagar.sql),
 * sem chave estrangeira: os vínculos com cadastros do desktop são conferidos aqui (422 com a lista dos problemas).
 */

const FIN = b.FIN;
const PRI = b.PRI;
const PUB = b.PUB;

const sn = (v, padrao = 'S') => (String(v ?? padrao).toUpperCase() === 'N' ? 'N' : (String(v ?? padrao).toUpperCase() === 'S' ? 'S' : padrao));
const inteiro = (v) => (v === undefined || v === null || v === '' ? 0 : Number(v));
const dataOk = (v) => b.dataValida(v);

async function existe(sql, valor, t = null) {
	if (!valor) return true;
	const [r] = await b.consultar(sql, { v: valor }, t);
	return !!r;
}

/** Confere os vínculos comuns (empresa, plano, centro de custo, projeto, nível, usuário). */
async function conferirVinculos(d, problemas) {
	if (d.filial !== undefined && !(await existe(`SELECT 1 FROM ${PRI()}.empresas WHERE FILIAL = :v`, d.filial))) problemas.push(`Empresa ${d.filial} não encontrada`);
	if (d.plano_id !== undefined && !(await existe(`SELECT 1 FROM ${PRI()}.plano_financeiro WHERE CODIGO = :v`, d.plano_id))) problemas.push(`Plano financeiro ${d.plano_id} não encontrado`);
	if (d.centro_custo_id !== undefined && !(await existe(`SELECT 1 FROM ${PRI()}.centro_custo WHERE CODIGO = :v`, d.centro_custo_id))) problemas.push(`Centro de custo ${d.centro_custo_id} não encontrado`);
	if (d.projeto_id !== undefined && !(await existe(`SELECT 1 FROM ${PUB()}.projeto WHERE ID_PROJETO = :v`, d.projeto_id))) problemas.push(`Projeto (obra) ${d.projeto_id} não encontrado`);
}

const NOMES = {
	filial: (a) => `(SELECT COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), TRIM(RAZAO_SOCIAL)) FROM ${PRI()}.empresas WHERE FILIAL = ${a}.FILIAL)`,
	plano: (a) => `(SELECT TRIM(NOME) FROM ${PRI()}.plano_financeiro WHERE CODIGO = ${a}.PLANO_ID)`,
	centro: (a) => `(SELECT TRIM(NOME) FROM ${PRI()}.centro_custo WHERE CODIGO = ${a}.CENTRO_CUSTO_ID)`,
	projeto: (a) => `(SELECT TRIM(DESCRICAO) FROM ${PUB()}.projeto WHERE ID_PROJETO = ${a}.PROJETO_ID)`,
	nivel: (col) => `(SELECT CODIGO FROM ${FIN()}.alcada_nivel WHERE ID = ${col})`,
	usuario: (col) => `(SELECT TRIM(NOME) FROM ${PUB()}.cad_vend WHERE CODIGO = ${col})`,
};

/*
 * Cada entidade: tabela, colunas (campo da API -> coluna), consulta com nomes, validação e o que impede a exclusão.
 */
const ENTIDADES = {
	niveis: {
		tabela: 'alcada_nivel', entidade: 'Nível de alçada', rotulo: (r) => `${r.codigo} - ${r.nome}`,
		colunas: { codigo: 'CODIGO', nome: 'NOME', ordem: 'ORDEM', valor_min: 'VALOR_MIN', valor_max: 'VALOR_MAX', horas_sla: 'HORAS_SLA', ativo: 'ATIVO' },
		rotulos: { codigo: 'Sigla', nome: 'Nome', ordem: 'Ordem na cadeia', valor_min: 'Valor a partir de', valor_max: 'Valor até', horas_sla: 'Prazo para decidir (horas)', ativo: 'Situação' },
		select: () => `SELECT a.ID AS id, a.CODIGO AS codigo, a.NOME AS nome, a.ORDEM AS ordem, a.VALOR_MIN AS valor_min, a.VALOR_MAX AS valor_max,
				a.HORAS_SLA AS horas_sla, a.ATIVO AS ativo,
				(SELECT COUNT(*) FROM ${FIN()}.alcada_aprovador x WHERE x.NIVEL_ID = a.ID AND x.ATIVO = 'S') AS qtd_aprovadores
			FROM ${FIN()}.alcada_nivel a`,
		async validar(c, id) {
			const p = [];
			const d = {
				codigo: String(c.codigo || '').trim().toUpperCase(), nome: String(c.nome || '').trim(), ordem: inteiro(c.ordem),
				valor_min: b.r2(c.valor_min), valor_max: b.r2(c.valor_max), horas_sla: inteiro(c.horas_sla || 24), ativo: sn(c.ativo),
			};
			if (!d.codigo) p.push('Informe a sigla do nível (ex.: N1)');
			else if (d.codigo.length > 10) p.push('A sigla deve ter até 10 caracteres');
			if (!d.nome) p.push('Informe o nome do nível');
			else if (d.nome.length > 60) p.push('O nome deve ter até 60 caracteres');
			if (!Number.isInteger(d.ordem) || d.ordem < 1 || d.ordem > 99) p.push('A ordem na cadeia deve ser um número de 1 a 99');
			if (d.valor_min < 0 || d.valor_max < 0) p.push('Os valores não podem ser negativos');
			if (d.valor_max > 0 && d.valor_max < d.valor_min) p.push('O valor "até" deve ser maior que o valor "a partir de" (0 = sem teto)');
			if (!Number.isInteger(d.horas_sla) || d.horas_sla < 1 || d.horas_sla > 720) p.push('O prazo para decidir deve ser de 1 a 720 horas');
			const [rep] = await b.consultar(`SELECT CODIGO AS codigo, ORDEM AS ordem FROM ${FIN()}.alcada_nivel WHERE (CODIGO = :c OR (ORDEM = :o AND ATIVO = 'S' AND :ativo = 'S')) AND ID <> :id LIMIT 1`, { c: d.codigo, o: d.ordem, ativo: d.ativo, id: id || 0 });
			if (rep) p.push(rep.codigo === d.codigo ? `Já existe o nível ${d.codigo}` : `O nível ${rep.codigo} já usa a ordem ${d.ordem}`);
			return { dados: d, problemas: p };
		},
		usos: [
			{ nome: 'aprovador(es)', sql: () => `SELECT COUNT(*) qtd FROM ${FIN()}.alcada_aprovador WHERE NIVEL_ID = :id` },
			{ nome: 'regra(s)', sql: () => `SELECT COUNT(*) qtd FROM ${FIN()}.alcada_regra WHERE NIVEL_MINIMO_ID = :id` },
			{ nome: 'etapa(s) de aprovação de títulos', sql: () => `SELECT COUNT(*) qtd FROM ${FIN()}.aprovacao_etapa WHERE NIVEL_ID = :id` },
		],
	},
	regras: {
		tabela: 'alcada_regra', entidade: 'Regra de alçada', rotulo: (r) => `${r.id} - ${r.descricao}`,
		colunas: { descricao: 'DESCRICAO', filial: 'FILIAL', plano_id: 'PLANO_ID', centro_custo_id: 'CENTRO_CUSTO_ID', projeto_id: 'PROJETO_ID', nivel_minimo_id: 'NIVEL_MINIMO_ID', escalona: 'ESCALONA', ativo: 'ATIVO' },
		rotulos: { descricao: 'Descrição', filial: 'Empresa', plano_id: 'Plano financeiro', centro_custo_id: 'Centro de custo', projeto_id: 'Projeto (obra)', nivel_minimo_id: 'Nível mínimo', escalona: 'Escalonamento (níveis)', ativo: 'Situação' },
		select: () => `SELECT a.ID AS id, a.DESCRICAO AS descricao, a.FILIAL AS filial, ${NOMES.filial('a')} AS filial_nome, a.PLANO_ID AS plano_id, ${NOMES.plano('a')} AS plano_nome,
				a.CENTRO_CUSTO_ID AS centro_custo_id, ${NOMES.centro('a')} AS centro_custo_nome, a.PROJETO_ID AS projeto_id, ${NOMES.projeto('a')} AS projeto_nome,
				a.NIVEL_MINIMO_ID AS nivel_minimo_id, ${NOMES.nivel('a.NIVEL_MINIMO_ID')} AS nivel_minimo, a.ESCALONA AS escalona, a.ATIVO AS ativo
			FROM ${FIN()}.alcada_regra a`,
		async validar(c) {
			const p = [];
			const d = {
				descricao: String(c.descricao || '').trim(), filial: inteiro(c.filial), plano_id: inteiro(c.plano_id), centro_custo_id: inteiro(c.centro_custo_id),
				projeto_id: inteiro(c.projeto_id), nivel_minimo_id: inteiro(c.nivel_minimo_id), escalona: inteiro(c.escalona), ativo: sn(c.ativo),
			};
			if (!d.descricao) p.push('Informe a descrição da regra');
			else if (d.descricao.length > 100) p.push('A descrição deve ter até 100 caracteres');
			if (!Number.isInteger(d.escalona) || d.escalona < 0 || d.escalona > 5) p.push('O escalonamento deve ser de 0 a 5 níveis');
			if (!d.nivel_minimo_id && !d.escalona) p.push('Informe o nível mínimo ou o escalonamento (senão a regra não muda nada)');
			if (!d.plano_id && !d.centro_custo_id && !d.projeto_id && !d.filial) p.push('Informe ao menos um critério: empresa, plano financeiro, centro de custo ou projeto');
			if (d.nivel_minimo_id && !(await existe(`SELECT 1 FROM ${FIN()}.alcada_nivel WHERE ID = :v`, d.nivel_minimo_id))) p.push('Nível mínimo não encontrado');
			await conferirVinculos(d, p);
			return { dados: d, problemas: p };
		},
		usos: [],
	},
	aprovadores: {
		tabela: 'alcada_aprovador', entidade: 'Aprovador de alçada', rotulo: (r) => `${r.id} - ${r.usuario_nome || r.usuario_id} (${r.nivel || r.nivel_id})`,
		colunas: { usuario_id: 'USUARIO_ID', nivel_id: 'NIVEL_ID', filial: 'FILIAL', centro_custo_id: 'CENTRO_CUSTO_ID', projeto_id: 'PROJETO_ID', plena: 'PLENA', vigencia_ini: 'VIGENCIA_INI', vigencia_fim: 'VIGENCIA_FIM', ativo: 'ATIVO' },
		rotulos: { usuario_id: 'Usuário', nivel_id: 'Nível', filial: 'Empresa', centro_custo_id: 'Centro de custo', projeto_id: 'Projeto (obra)', plena: 'Alçada plena', vigencia_ini: 'Vigência a partir de', vigencia_fim: 'Vigência até', ativo: 'Situação' },
		select: () => `SELECT a.ID AS id, a.USUARIO_ID AS usuario_id, ${NOMES.usuario('a.USUARIO_ID')} AS usuario_nome, a.NIVEL_ID AS nivel_id, ${NOMES.nivel('a.NIVEL_ID')} AS nivel,
				a.FILIAL AS filial, ${NOMES.filial('a')} AS filial_nome, a.CENTRO_CUSTO_ID AS centro_custo_id, ${NOMES.centro('a')} AS centro_custo_nome,
				a.PROJETO_ID AS projeto_id, ${NOMES.projeto('a')} AS projeto_nome, a.PLENA AS plena,
				DATE_FORMAT(a.VIGENCIA_INI, '%Y-%m-%d') AS vigencia_ini, DATE_FORMAT(a.VIGENCIA_FIM, '%Y-%m-%d') AS vigencia_fim, a.ATIVO AS ativo,
				IF(a.ATIVO = 'S' AND a.VIGENCIA_INI <= CURDATE() AND (a.VIGENCIA_FIM IS NULL OR a.VIGENCIA_FIM >= CURDATE()), 'S', 'N') AS vigente
			FROM ${FIN()}.alcada_aprovador a`,
		async validar(c, id) {
			const p = [];
			const d = {
				usuario_id: inteiro(c.usuario_id), nivel_id: inteiro(c.nivel_id), filial: inteiro(c.filial), centro_custo_id: inteiro(c.centro_custo_id),
				projeto_id: inteiro(c.projeto_id), plena: sn(c.plena, 'N'), vigencia_ini: dataOk(c.vigencia_ini) || agoraTexto().slice(0, 10),
				vigencia_fim: c.vigencia_fim ? dataOk(c.vigencia_fim) : null, ativo: sn(c.ativo),
			};
			if (!d.usuario_id) p.push('Informe o usuário');
			else if (!(await existe(`SELECT 1 FROM ${PUB()}.cad_vend WHERE CODIGO = :v AND ATIVO = 'S'`, d.usuario_id))) p.push('Usuário não encontrado ou inativo');
			if (!d.nivel_id) p.push('Informe o nível');
			else if (!(await existe(`SELECT 1 FROM ${FIN()}.alcada_nivel WHERE ID = :v`, d.nivel_id))) p.push('Nível não encontrado');
			if (c.vigencia_fim && !d.vigencia_fim) p.push('Vigência até: data inválida');
			if (d.vigencia_fim && d.vigencia_fim < d.vigencia_ini) p.push('A vigência final deve ser depois da inicial');
			await conferirVinculos(d, p);
			if (!p.length && d.ativo === 'S') {
				const [rep] = await b.consultar(`SELECT ID AS id FROM ${FIN()}.alcada_aprovador
					WHERE ATIVO = 'S' AND USUARIO_ID = :u AND NIVEL_ID = :n AND FILIAL = :f AND CENTRO_CUSTO_ID = :cc AND PROJETO_ID = :pj AND ID <> :id
					  AND VIGENCIA_INI <= IFNULL(:fim, '9999-12-31') AND IFNULL(VIGENCIA_FIM, '9999-12-31') >= :ini LIMIT 1`,
				{ u: d.usuario_id, n: d.nivel_id, f: d.filial, cc: d.centro_custo_id, pj: d.projeto_id, id: id || 0, ini: d.vigencia_ini, fim: d.vigencia_fim });
				if (rep) p.push(`Este usuário já é aprovador deste nível com a mesma empresa, centro de custo e projeto na mesma vigência (vínculo ${rep.id})`);
			}
			return { dados: d, problemas: p };
		},
		usos: [],
	},
	substitutos: {
		tabela: 'alcada_substituto', entidade: 'Substituto de aprovador', rotulo: (r) => `${r.id} - ${r.titular_nome || r.titular_id} → ${r.substituto_nome || r.substituto_id}`,
		colunas: { titular_id: 'TITULAR_ID', substituto_id: 'SUBSTITUTO_ID', inicio: 'INICIO', fim: 'FIM', motivo: 'MOTIVO', cancelado: 'CANCELADO' },
		rotulos: { titular_id: 'Aprovador afastado', substituto_id: 'Substituto', inicio: 'Início', fim: 'Fim', motivo: 'Motivo', cancelado: 'Cancelado' },
		select: () => `SELECT a.ID AS id, a.TITULAR_ID AS titular_id, ${NOMES.usuario('a.TITULAR_ID')} AS titular_nome, a.SUBSTITUTO_ID AS substituto_id,
				${NOMES.usuario('a.SUBSTITUTO_ID')} AS substituto_nome, DATE_FORMAT(a.INICIO, '%Y-%m-%d') AS inicio, DATE_FORMAT(a.FIM, '%Y-%m-%d') AS fim,
				a.MOTIVO AS motivo, a.CANCELADO AS cancelado,
				IF(a.CANCELADO = 'N' AND a.INICIO <= CURDATE() AND a.FIM >= CURDATE(), 'S', 'N') AS vigente
			FROM ${FIN()}.alcada_substituto a`,
		async validar(c, id) {
			const p = [];
			const d = {
				titular_id: inteiro(c.titular_id), substituto_id: inteiro(c.substituto_id), inicio: dataOk(c.inicio), fim: dataOk(c.fim),
				motivo: String(c.motivo || '').trim(), cancelado: sn(c.cancelado, 'N'),
			};
			if (!d.titular_id) p.push('Informe o aprovador afastado');
			else if (!(await existe(`SELECT 1 FROM ${FIN()}.alcada_aprovador WHERE USUARIO_ID = :v AND ATIVO = 'S'`, d.titular_id))) p.push('O afastado precisa ser aprovador de algum nível');
			if (!d.substituto_id) p.push('Informe o substituto');
			else if (!(await existe(`SELECT 1 FROM ${PUB()}.cad_vend WHERE CODIGO = :v AND ATIVO = 'S'`, d.substituto_id))) p.push('Substituto não encontrado ou inativo');
			if (d.titular_id && d.titular_id === d.substituto_id) p.push('O substituto deve ser outra pessoa');
			if (!d.inicio || !d.fim) p.push('Informe o início e o fim do afastamento');
			else if (d.fim < d.inicio) p.push('O fim deve ser depois do início');
			if (d.motivo.length > 200) p.push('O motivo deve ter até 200 caracteres');
			if (!p.length && d.cancelado === 'N') {
				const [rep] = await b.consultar(`SELECT ID AS id FROM ${FIN()}.alcada_substituto WHERE CANCELADO = 'N' AND TITULAR_ID = :t AND ID <> :id AND INICIO <= :fim AND FIM >= :ini LIMIT 1`,
					{ t: d.titular_id, id: id || 0, ini: d.inicio, fim: d.fim });
				if (rep) p.push(`Já existe um substituto para este aprovador no período (registro ${rep.id})`);
			}
			return { dados: d, problemas: p };
		},
		usos: [],
	},
	motivos: {
		tabela: 'motivo_reprovacao', entidade: 'Motivo de reprovação', rotulo: (r) => r.descricao,
		colunas: { descricao: 'DESCRICAO', ordem: 'ORDEM', ativo: 'ATIVO' },
		rotulos: { descricao: 'Descrição', ordem: 'Ordem', ativo: 'Situação' },
		select: () => `SELECT a.ID AS id, a.DESCRICAO AS descricao, a.ORDEM AS ordem, a.ATIVO AS ativo FROM ${FIN()}.motivo_reprovacao a`,
		async validar(c, id) {
			const p = [];
			const d = { descricao: String(c.descricao || '').trim(), ordem: inteiro(c.ordem), ativo: sn(c.ativo) };
			if (!d.descricao) p.push('Informe a descrição');
			else if (d.descricao.length > 100) p.push('A descrição deve ter até 100 caracteres');
			if (!Number.isInteger(d.ordem) || d.ordem < 0 || d.ordem > 999) p.push('A ordem deve ser de 0 a 999');
			const [rep] = await b.consultar(`SELECT ID FROM ${FIN()}.motivo_reprovacao WHERE UPPER(TRIM(DESCRICAO)) = :d AND ID <> :id LIMIT 1`, { d: d.descricao.toUpperCase(), id: id || 0 });
			if (rep) p.push('Já existe um motivo com esta descrição');
			return { dados: d, problemas: p };
		},
		usos: [],
	},
};

function entidade(nome) {
	const e = ENTIDADES[nome];
	if (!e) throw new ErroAlcada(404, 'Cadastro não encontrado.');
	return e;
}

async function listar(nome, { ativo, texto } = {}) {
	const e = entidade(nome);
	const where = [];
	const rep = {};
	if (['S', 'N'].includes(ativo) && e.colunas.ativo) { where.push('a.ATIVO = :ativo'); rep.ativo = ativo; }
	const linhas = await b.consultar(`SELECT * FROM (${e.select()}${where.length ? ` WHERE ${where.join(' AND ')}` : ''}) x`, rep);
	const termo = String(texto || '').trim().toLowerCase();
	const filtradas = termo ? linhas.filter((l) => Object.values(l).some((v) => String(v ?? '').toLowerCase().includes(termo))) : linhas;
	return ordenar(nome, filtradas);
}

// Ordenação em JS (a consulta já traz os nomes): evita repetir subconsultas no ORDER BY
function ordenar(nome, linhas) {
	const cmp = (a, c) => (a < c ? -1 : a > c ? 1 : 0);
	if (nome === 'niveis') return linhas.sort((a, c) => cmp(a.ordem, c.ordem) || cmp(a.id, c.id));
	if (nome === 'aprovadores') return linhas.sort((a, c) => cmp(a.nivel || '', c.nivel || '') || cmp(String(a.usuario_nome || ''), String(c.usuario_nome || '')));
	if (nome === 'substitutos') return linhas.sort((a, c) => cmp(c.inicio || '', a.inicio || '') || cmp(c.id, a.id));
	if (nome === 'motivos') return linhas.sort((a, c) => cmp(a.ordem, c.ordem) || cmp(a.descricao, c.descricao));
	return linhas.sort((a, c) => cmp(c.id, a.id));
}

async function ler(nome, id, t = null) {
	const e = entidade(nome);
	const [r] = await b.consultar(`SELECT * FROM (${e.select()} WHERE a.ID = :id) x`, { id }, t);
	return r || null;
}

async function gravar(nome, id, corpo, quem) {
	const e = entidade(nome);
	const antes = id ? await ler(nome, id) : null;
	if (id && !antes) throw new ErroAlcada(404, `${e.entidade} ${id} não encontrado.`);
	const { dados, problemas } = await e.validar(corpo || {}, id);
	if (problemas.length) throw new ErroAlcada(422, problemas.join('; '), { erros: problemas });
	const agora = agoraTexto();
	const cols = Object.entries(e.colunas);
	const valores = Object.fromEntries(cols.map(([k]) => [k, dados[k]]));
	const temData = ['alcada_nivel', 'alcada_regra', 'alcada_aprovador', 'alcada_substituto'].includes(e.tabela);
	let novoId = id;
	if (id) {
		await b.executar(`UPDATE ${FIN()}.${e.tabela} SET ${cols.map(([k, c]) => `${c} = :${k}`).join(', ')}${temData ? ', ALTERADO_EM = :agora' : ''} WHERE ID = :id`, { ...valores, agora, id });
	} else {
		const extras = temData ? (e.tabela === 'alcada_substituto' ? { CRIADO_EM: agora, CRIADO_POR: quem || 0 } : { CRIADO_EM: agora }) : {};
		novoId = await b.inserir(`INSERT INTO ${FIN()}.${e.tabela} (${[...cols.map(([, c]) => c), ...Object.keys(extras)].join(', ')})
			VALUES (${[...cols.map(([k]) => `:${k}`), ...Object.keys(extras).map((k) => `:x_${k}`)].join(', ')})`,
		{ ...valores, ...Object.fromEntries(Object.entries(extras).map(([k, v]) => [`x_${k}`, v])) });
	}
	const depois = await ler(nome, novoId);
	// Substituição e mudança de aprovadores/níveis/regras: as cadeias em aberto são refeitas pelo motor
	if (['aprovadores', 'substitutos', 'niveis', 'regras'].includes(nome)) await marcarParaRemontar();
	return { antes, depois, entidade: e };
}

async function excluir(nome, id) {
	const e = entidade(nome);
	const antes = await ler(nome, id);
	if (!antes) throw new ErroAlcada(404, `${e.entidade} ${id} não encontrado.`);
	const usos = [];
	for (const u of e.usos) {
		const [r] = await b.consultar(u.sql(), { id });
		if (Number(r && r.qtd) > 0) usos.push(`${r.qtd} ${u.nome}`);
	}
	if (usos.length) throw new ErroAlcada(409, `${e.entidade} em uso (${usos.join(', ')}): inative em vez de excluir.`, { usos });
	await b.executar(`DELETE FROM ${FIN()}.${e.tabela} WHERE ID = :id`, { id });
	if (['aprovadores', 'substitutos', 'niveis', 'regras'].includes(nome)) await marcarParaRemontar();
	return { antes, entidade: e };
}

/**
 * Depois de mudar níveis, regras, aprovadores ou substitutos: títulos aguardando decisão (A) sem nenhuma decisão
 * no ciclo atual remontam a cadeia (a sincronização faz isso). Títulos com decisão já tomada no ciclo mantêm a cadeia.
 */
async function marcarParaRemontar() {
	await b.executar(`UPDATE ${FIN()}.aprovacao_titulo a SET a.REABRIR = 'S'
		WHERE a.SITUACAO = 'A' AND a.REABRIR = 'N'
		  AND NOT EXISTS (SELECT 1 FROM (SELECT PAGAR_ID, CICLO FROM ${FIN()}.aprovacao_etapa WHERE SITUACAO IN ('S', 'R') AND DECIDIDO_POR > 0) e
		                   WHERE e.PAGAR_ID = a.PAGAR_ID AND e.CICLO = a.CICLO)`);
}

module.exports = { ENTIDADES, listar, ler, gravar, excluir, marcarParaRemontar };
