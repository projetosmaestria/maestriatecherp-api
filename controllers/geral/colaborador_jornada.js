const { QueryTypes } = require('sequelize');
const db = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const capacidadeEquipe = require('../../utils/capacidade_equipe');
const F = require('./colaborador_jornada_filtros');

/*
 * Projetos > Horas > Capacidade da equipe (gestão de projetos, etapa 4, decisões 12 e 13): jornada semanal de cada
 * colaborador (minutos de segunda a domingo e a empresa cujos feriados valem para ele) e as ausências (folga,
 * atestado, treinamento, outro; dia inteiro ou horas por dia). Quem não tem jornada usa a jornada padrão
 * (parâmetro projeto_jornada_padrao). Usado na visão Equipe do cronograma (utils/capacidade_equipe.js).
 * 1047.01 consulta, 1047.02 inclui, altera e exclui. Log de auditoria em tudo.
 */

const PERMISSAO = { consultar: '1047.01', alterar: '1047.02' };
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Gerenciamento de Projeto &gt; Cadastro &gt; 1047 - Custo e capacidade da equipe';
const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');
const consultar = (sql, replacements = {}, transaction) => db.query(sql, { replacements, transaction, type: QueryTypes.SELECT });
const executar = (sql, replacements = {}, transaction, type = QueryTypes.UPDATE) => db.query(sql, { replacements, transaction, type });
const agora = () => new Date().toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).replace('T', ' ');
const n = (v) => Number(v) || 0;
const dataValida = (v) => {
	const s = String(v || '').slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(s) && s > '1900-01-01' && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s ? s : null;
};
const dataBr = (s) => (s ? String(s).slice(0, 10).split('-').reverse().join('/') : '');
const DIAS = [
	{ chave: 'seg', coluna: 'MINUTOS_SEG', nome: 'Segunda' }, { chave: 'ter', coluna: 'MINUTOS_TER', nome: 'Terça' },
	{ chave: 'qua', coluna: 'MINUTOS_QUA', nome: 'Quarta' }, { chave: 'qui', coluna: 'MINUTOS_QUI', nome: 'Quinta' },
	{ chave: 'sex', coluna: 'MINUTOS_SEX', nome: 'Sexta' }, { chave: 'sab', coluna: 'MINUTOS_SAB', nome: 'Sábado' },
	{ chave: 'dom', coluna: 'MINUTOS_DOM', nome: 'Domingo' },
];
const TIPOS = capacidadeEquipe.TIPOS_AUSENCIA;

/** Minutos → "8h", "7h30", "—". */
const horas = (m) => { m = n(m); if (!m) return '—'; const h = Math.floor(m / 60); const r = m % 60; return r ? `${h}h${String(r).padStart(2, '0')}` : `${h}h`; };
/** Duração da tela (8, 8:30, 8h30, 8,5) → minutos; null vazio; NaN inválido. */
function minutos(v) {
	if (v === null || v === undefined || String(v).trim() === '') return null;
	if (typeof v === 'number') return Math.round(v * 60);
	const t = String(v).trim().toLowerCase().replace(/\s/g, '');
	let m = t.match(/^(\d{1,2})(?::|h)(\d{1,2})?m?$/);
	if (m) return Number(m[1]) * 60 + Number(m[2] || 0);
	m = t.match(/^(\d{1,2})(?:[.,](\d+))?h?$/);
	if (m) return Math.round(Number(`${m[1]}.${m[2] || 0}`) * 60);
	return NaN;
}

/** "Seg a sex 8h; sáb 4h" a partir dos minutos de cada dia. */
function resumo(j) {
	const valores = DIAS.map((d) => n(j[d.coluna]));
	const partes = [];
	let i = 0;
	while (i < 7) {
		if (!valores[i]) { i++; continue; }
		let k = i;
		while (k + 1 < 7 && valores[k + 1] === valores[i]) k++;
		const nome = (x) => DIAS[x].nome.slice(0, 3).toLowerCase();
		partes.push(`${k > i ? `${nome(i)} a ${nome(k)}` : nome(i)} ${horas(valores[i])}`);
		i = k + 1;
	}
	const texto = partes.join('; ') || 'sem expediente';
	return texto.charAt(0).toUpperCase() + texto.slice(1);
}

function semPermissao(res, acao, codigo) {
	const nome = codigo === PERMISSAO.consultar ? 'Consultar' : 'Alterar';
	return res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${nome} (${codigo})</small>` });
}

const ROTULOS = { colaborador: 'Colaborador', ...Object.fromEntries(DIAS.map((d) => [d.chave, d.nome])), empresa: 'Feriados da empresa', observacao: 'Observação' };
const LOG = { tabela: 'colaborador_jornada', entidade: 'Jornada do colaborador', rotulos: ROTULOS };
const paraLog = (j) => (j ? {
	colaborador: `${j.colaborador_id} - ${j.nome_colaborador || ''}`,
	...Object.fromEntries(DIAS.map((d) => [d.chave, horas(j[d.coluna])])),
	empresa: j.empresa_feriados ? `${j.empresa_feriados} - ${j.nome_empresa || ''}` : 'Todas as empresas',
	observacao: j.observacao || '',
} : null);
const ROTULOS_AUS = { colaborador: 'Colaborador', periodo: 'Período', tipo: 'Tipo', horas: 'Horas ausentes por dia', motivo: 'Motivo' };
const LOG_AUS = { tabela: 'colaborador_ausencia', entidade: 'Ausência do colaborador', rotulos: ROTULOS_AUS };
const paraLogAus = (a) => (a ? {
	colaborador: `${a.colaborador_id} - ${a.nome_colaborador || ''}`,
	periodo: a.inicio === a.fim ? dataBr(a.inicio) : `${dataBr(a.inicio)} a ${dataBr(a.fim)}`,
	tipo: TIPOS[a.tipo] || a.tipo,
	horas: a.minutos_dia === null ? 'Dia inteiro' : horas(a.minutos_dia),
	motivo: a.motivo || '',
} : null);

const SELECT_BASE = () => `j.ID id, j.COLABORADOR_ID colaborador_id, ${DIAS.map((d) => `j.${d.coluna}`).join(', ')}, j.EMPRESA_FERIADOS empresa_feriados,
	j.OBSERVACAO observacao, ROUND(${F.SEMANA} / 60, 2) horas_semana, ${F.NOME.colaborador()} nome_colaborador, ${F.NOME.ativo()} colaborador_ativo,
	${F.NOME.empresa()} nome_empresa, ${F.AUSENCIAS_FUTURAS()} ausencias_futuras, ${F.AUSENTE_HOJE()} ausente_hoje,
	DATE_FORMAT(j.DATA_CADASTRO, '%Y-%m-%d %H:%i') data_cadastro, ${F.NOME.cadastradoPor()} nome_cadastrado_por`;
const formatar = (j) => ({ ...j, horas_semana: Number(j.horas_semana), ausencias_futuras: n(j.ausencias_futuras), resumo: resumo(j), dias: DIAS.map((d) => ({ chave: d.chave, nome: d.nome, minutos: n(j[d.coluna]) })) });

const ORDENACOES = { id: 'j.ID', nome_colaborador: 'nome_colaborador', horas_semana: 'horas_semana', nome_empresa: 'nome_empresa', ausencias_futuras: 'ausencias_futuras', data_cadastro: 'j.DATA_CADASTRO' };
function ordemPedida(ordem, extras) {
	let lista = [];
	try { lista = typeof ordem === 'string' ? JSON.parse(ordem) : Array.isArray(ordem) ? ordem : []; } catch (e) { lista = []; }
	const partes = [];
	for (const o of Array.isArray(lista) ? lista : []) {
		const campo = String((o && o.campo) || '').replace(/^col_/, '');
		const expr = ORDENACOES[o && o.campo] || (extras.includes(campo) ? `col_${campo}` : null);
		if (expr) partes.push(`${expr} ${String(o.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC'}`);
	}
	return [...partes, 'nome_colaborador ASC'].join(', ');
}

/** GET /colaborador_jornada */
module.exports.index = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO.consultar, req.userId))) return semPermissao(res, 'consultar a capacidade da equipe', PERMISSAO.consultar);
		const q = req.query;
		const where = [];
		const repl = {};
		const texto = String(q.texto || '').trim();
		if (texto) {
			texto.split(/\s+/).slice(0, 6).forEach((p, i) => {
				repl[`t${i}`] = `%${p.replace(/[\\%_]/g, (x) => `\\${x}`)}%`;
				where.push(`(${F.NOME.colaborador()} LIKE :t${i} OR j.OBSERVACAO LIKE :t${i}${/^\d+$/.test(p) ? ` OR j.COLABORADOR_ID = ${Number(p)}` : ''})`);
			});
		}
		if (q.ativos === '1') where.push(`COALESCE(${F.NOME.ativo()}, 'S') <> 'N'`);
		if (q.ausentes === 'S') where.push(`${F.AUSENTE_HOJE()} = 'S'`);
		if (q.avancado) {
			try {
				const compilado = compilar(q.avancado, F.campos(), { permitido: await F.permitido(req) });
				if (compilado.sql) { where.push(compilado.sql); Object.assign(repl, compilado.repl); }
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}
		const de = `FROM ${PUB()}.colaborador_jornada j ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`;
		const [tot] = await consultar(`SELECT COUNT(*) total ${de}`, repl);
		if (q.somente_total === '1') return res.json({ total: n(tot.total) });
		const catalogo = F.colunas();
		const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
		const limit = q.limit === undefined || q.limit === '' || Number.isNaN(parseInt(q.limit, 10)) ? 100 : parseInt(q.limit, 10);
		const pagina = limit > 0 ? ` LIMIT ${Math.min(limit, 5000)} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
		const dados = await consultar(`SELECT ${SELECT_BASE()}${colunasGrid.selectExtra(catalogo, extras)} ${de} ORDER BY ${ordemPedida(q.ordem, extras)}${pagina}`, repl);
		const padrao = await capacidadeEquipe.jornadaPadrao();
		res.json({ total: n(tot.total), data: dados.map(formatar), jornada_padrao: { horas_dia: padrao[1] / 60, resumo: resumo({ MINUTOS_SEG: padrao[1], MINUTOS_TER: padrao[2], MINUTOS_QUA: padrao[3], MINUTOS_QUI: padrao[4], MINUTOS_SEX: padrao[5] }) } });
	} catch (erro) {
		console.error('Erro ao listar a capacidade da equipe:', erro);
		res.status(500).json({ message: 'Erro ao listar a capacidade da equipe.' });
	}
};

module.exports.filtros = (req, res) => F.catalogo(req, res);

async function carregar(id, transaction) {
	const [j] = await consultar(`SELECT ${SELECT_BASE()} FROM ${PUB()}.colaborador_jornada j WHERE j.ID = :id`, { id }, transaction);
	return j ? formatar(j) : null;
}

const SELECT_AUS = () => `a.ID id, a.COLABORADOR_ID colaborador_id, DATE_FORMAT(a.INICIO, '%Y-%m-%d') inicio, DATE_FORMAT(a.FIM, '%Y-%m-%d') fim,
	a.TIPO tipo, a.MINUTOS_DIA minutos_dia, a.MOTIVO motivo, DATEDIFF(a.FIM, a.INICIO) + 1 dias,
	(SELECT COALESCE(NULLIF(TRIM(v.NOME), ''), TRIM(v.APELIDO)) FROM ${PUB()}.cad_vend v WHERE v.CODIGO = a.COLABORADOR_ID) nome_colaborador,
	IF(a.FIM < CURDATE(), 'S', 'N') passada`;
const formatarAus = (a) => ({ ...a, minutos_dia: a.minutos_dia === null ? null : n(a.minutos_dia), dias: n(a.dias), tipo_nome: TIPOS[a.tipo] || a.tipo });

/** Ausências do colaborador (todas as futuras e as do último ano) e as férias do Controle de férias. */
async function ausenciasDe(colaborador) {
	const lista = await consultar(`SELECT ${SELECT_AUS()} FROM ${PUB()}.colaborador_ausencia a WHERE a.COLABORADOR_ID = :colaborador
		AND a.FIM >= DATE_SUB(CURDATE(), INTERVAL 1 YEAR) ORDER BY a.INICIO DESC`, { colaborador });
	let ferias = [];
	try {
		ferias = await consultar(`SELECT DATE_FORMAT(DATA_FERIAS_INICIAL, '%Y-%m-%d') inicio, DATE_FORMAT(DATA_FERIAS_FINAL, '%Y-%m-%d') fim
			FROM ${bancoEmpresa.banco('financeiro')}.folha_ferias WHERE ID_COLABORADOR = :colaborador AND DATA_FERIAS_INICIAL > '1900-01-01'
			AND DATA_FERIAS_FINAL >= DATE_SUB(CURDATE(), INTERVAL 1 YEAR) ORDER BY DATA_FERIAS_INICIAL DESC`, { colaborador });
	} catch (erro) {
		if (!(erro && (erro.original || erro).errno === 1146)) throw erro;
	}
	return { ausencias: lista.map(formatarAus), ferias };
}

/** GET /colaborador_jornada/:id */
module.exports.read = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO.consultar, req.userId))) return semPermissao(res, 'consultar a capacidade da equipe', PERMISSAO.consultar);
		const j = await carregar(Number(helper.verificarDecodificarPk(req.params.id)) || 0);
		if (!j) return res.status(404).json({ message: `Jornada ${req.params.id} não encontrada.` });
		res.json({ ...j, ...(await ausenciasDe(j.colaborador_id)) });
	} catch (erro) {
		console.error('Erro ao ler a jornada:', erro);
		res.status(500).json({ message: 'Erro ao ler a jornada.' });
	}
};

/** GET /colaborador_jornada/colaborador/:id — jornada (ou null = padrão), ausências e férias de um colaborador. */
module.exports.doColaborador = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO.consultar, req.userId))) return semPermissao(res, 'consultar a capacidade da equipe', PERMISSAO.consultar);
		const colaborador = Number(req.params.id) || 0;
		const [j] = await consultar(`SELECT ID id FROM ${PUB()}.colaborador_jornada WHERE COLABORADOR_ID = :colaborador`, { colaborador });
		res.json({ jornada: j ? await carregar(j.id) : null, ...(await ausenciasDe(colaborador)) });
	} catch (erro) {
		console.error('Erro ao ler a capacidade do colaborador:', erro);
		res.status(500).json({ message: 'Erro ao ler a capacidade do colaborador.' });
	}
};

async function colaboradorValido(colaborador, problemas, atual) {
	if (!colaborador) { problemas.push('Informe o colaborador.'); return; }
	const [v] = await consultar(`SELECT ATIVO ativo, COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)) nome FROM ${PUB()}.cad_vend WHERE CODIGO = :colaborador`, { colaborador });
	if (!v) problemas.push(`Colaborador ${colaborador} não encontrado.`);
	else if (v.ativo === 'N' && n(atual) !== colaborador) problemas.push(`O colaborador ${v.nome} está inativo.`);
}

async function montar(body, atual) {
	const problemas = [];
	const tem = (k) => Object.prototype.hasOwnProperty.call(body, k);
	const colaborador = tem('colaborador_id') ? Number(body.colaborador_id) || 0 : n(atual && atual.colaborador_id);
	await colaboradorValido(colaborador, problemas, atual && atual.colaborador_id);
	const dados = { COLABORADOR_ID: colaborador };
	const entrada = body.dias && typeof body.dias === 'object' ? body.dias : body;
	for (const d of DIAS) {
		const bruto = Object.prototype.hasOwnProperty.call(entrada, d.chave) ? entrada[d.chave] : (atual ? atual[d.coluna] / 60 : 0);
		const m = minutos(bruto);
		if (Number.isNaN(m) || (m !== null && (m < 0 || m > 24 * 60))) problemas.push(`${d.nome}: informe as horas (ex.: 8, 8:30 ou 4h) até 24 horas.`);
		dados[d.coluna] = Number.isNaN(m) || m === null ? 0 : m;
	}
	if (!problemas.length && DIAS.every((d) => !dados[d.coluna])) problemas.push('Informe as horas de pelo menos um dia da semana.');
	const empresa = tem('empresa_feriados') ? Number(body.empresa_feriados) || null : atual ? atual.empresa_feriados || null : null;
	if (empresa) {
		const [e] = await consultar(`SELECT FILIAL FROM ${PRI()}.empresas WHERE FILIAL = :empresa`, { empresa });
		if (!e) problemas.push(`Empresa ${empresa} não encontrada.`);
	}
	dados.EMPRESA_FERIADOS = empresa;
	dados.OBSERVACAO = tem('observacao') ? String(body.observacao ?? '').trim() : (atual && atual.observacao) || '';
	if (dados.OBSERVACAO.length > 255) problemas.push('Observação: no máximo 255 caracteres.');
	if (colaborador && !problemas.some((p) => p.startsWith('Colaborador'))) {
		const [dup] = await consultar(`SELECT ID id FROM ${PUB()}.colaborador_jornada WHERE COLABORADOR_ID = :colaborador AND ID <> :id`, { colaborador, id: atual ? atual.id : 0 });
		if (dup) problemas.push(`Este colaborador já tem jornada cadastrada (código ${dup.id}). Altere esse registro.`);
	}
	return { problemas, dados };
}

const corrija = (res, problemas) => res.status(422).json({ message: `Corrija antes de gravar:<br>${problemas.join('<br>')}`, erros: problemas });

/** POST /colaborador_jornada */
module.exports.create = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO.alterar, req.userId))) return semPermissao(res, 'cadastrar a jornada da equipe', PERMISSAO.alterar);
		const { problemas, dados } = await montar(req.body || {}, null);
		if (problemas.length) return corrija(res, problemas);
		const colunas = Object.keys(dados);
		const [id] = await executar(`INSERT INTO ${PUB()}.colaborador_jornada (${colunas.join(', ')}, USUARIO_ID, DATA_CADASTRO) VALUES (${colunas.map((c) => `:${c}`).join(', ')}, :usuario, :agora)`,
			{ ...dados, usuario: n(req.userId), agora: agora() }, undefined, QueryTypes.INSERT);
		const novo = await carregar(id);
		await auditoria.registrar(req, { ...LOG, registroId: id, acao: 'I', depois: paraLog(novo), descricao: `${novo.nome_colaborador}: ${novo.resumo}` });
		res.status(201).json({ message: 'Jornada gravada.', data: novo });
	} catch (erro) {
		console.error('Erro ao gravar a jornada:', erro);
		res.status(500).json({ message: 'Erro ao gravar a jornada. Nada foi gravado.' });
	}
};

/** PUT /colaborador_jornada/:id */
module.exports.update = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO.alterar, req.userId))) return semPermissao(res, 'alterar a jornada da equipe', PERMISSAO.alterar);
		const id = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const atual = await carregar(id);
		if (!atual) return res.status(404).json({ message: `Jornada ${req.params.id} não encontrada.` });
		const { problemas, dados } = await montar(req.body || {}, atual);
		if (problemas.length) return corrija(res, problemas);
		await executar(`UPDATE ${PUB()}.colaborador_jornada SET ${Object.keys(dados).map((c) => `${c} = :${c}`).join(', ')}, ALTERADO_POR = :usuario, DATA_ALTERACAO = :agora WHERE ID = :id`,
			{ ...dados, usuario: n(req.userId), agora: agora(), id });
		const novo = await carregar(id);
		await auditoria.registrar(req, { ...LOG, registroId: id, acao: 'A', antes: paraLog(atual), depois: paraLog(novo), descricao: `${novo.nome_colaborador}: ${novo.resumo}` });
		res.json({ message: 'Jornada alterada.', data: novo });
	} catch (erro) {
		console.error('Erro ao alterar a jornada:', erro);
		res.status(500).json({ message: 'Erro ao alterar a jornada. Nada foi gravado.' });
	}
};

/** DELETE /colaborador_jornada/:id (vários separados por vírgula): o colaborador volta à jornada padrão; as ausências ficam. */
module.exports.delete = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO.alterar, req.userId))) return semPermissao(res, 'excluir a jornada da equipe', PERMISSAO.alterar);
		const ids = [...new Set(String(req.params.id || '').split(',').map((v) => Number(helper.verificarDecodificarPk(v)) || 0).filter(Boolean))].slice(0, 500);
		if (!ids.length) return res.status(422).json({ message: 'Informe os registros a excluir.' });
		const lista = (await Promise.all(ids.map((id) => carregar(id)))).filter(Boolean);
		if (lista.length !== ids.length) return res.status(404).json({ message: 'Algum registro não foi encontrado. Nada foi excluído.' });
		await executar(`DELETE FROM ${PUB()}.colaborador_jornada WHERE ID IN (:ids)`, { ids }, undefined, QueryTypes.DELETE);
		await auditoria.registrarLote(req, lista.map((j) => ({ ...LOG, registroId: j.id, acao: 'E', antes: paraLog(j), descricao: `${j.nome_colaborador}: ${j.resumo}` })));
		res.json({ message: `${ids.length === 1 ? 'Jornada excluída' : `${ids.length} jornadas excluídas`}: passa a valer a jornada padrão.`, excluidos: ids.length });
	} catch (erro) {
		console.error('Erro ao excluir a jornada:', erro);
		res.status(500).json({ message: 'Erro ao excluir a jornada. Nada foi excluído.' });
	}
};

// ------------------------------------------------------------------------------------------------
// Ausências
// ------------------------------------------------------------------------------------------------

async function carregarAus(id) {
	const [a] = await consultar(`SELECT ${SELECT_AUS()} FROM ${PUB()}.colaborador_ausencia a WHERE a.ID = :id`, { id });
	return a ? formatarAus(a) : null;
}

async function montarAus(body, atual) {
	const problemas = [];
	const tem = (k) => Object.prototype.hasOwnProperty.call(body, k);
	const colaborador = tem('colaborador_id') ? Number(body.colaborador_id) || 0 : n(atual && atual.colaborador_id);
	await colaboradorValido(colaborador, problemas, atual && atual.colaborador_id);
	const inicio = tem('inicio') ? dataValida(body.inicio) : atual && atual.inicio;
	const fim = tem('fim') ? dataValida(body.fim) || inicio : (atual && atual.fim) || inicio;
	if (!inicio) problemas.push('Informe o início da ausência.');
	else if (fim < inicio) problemas.push('O fim da ausência não pode ser antes do início.');
	else if ((Date.parse(fim) - Date.parse(inicio)) / 86400000 > 366) problemas.push('A ausência pode ter no máximo um ano: cadastre períodos menores.');
	const tipo = tem('tipo') ? String(body.tipo || '') : (atual && atual.tipo) || 'F';
	if (!TIPOS[tipo]) problemas.push('Tipo de ausência inválido.');
	const diaInteiro = tem('dia_inteiro') ? ['1', 'S', 'true', true, 1].includes(body.dia_inteiro) : atual ? atual.minutos_dia === null : true;
	let m = null;
	if (!diaInteiro) {
		m = minutos(tem('horas_dia') ? body.horas_dia : atual && atual.minutos_dia !== null ? atual.minutos_dia / 60 : null);
		if (m === null || Number.isNaN(m) || m <= 0 || m > 24 * 60) problemas.push('Informe as horas ausentes por dia (ex.: 2 ou 2:30), ou marque "Dia inteiro".');
	}
	const motivo = tem('motivo') ? String(body.motivo ?? '').trim() : (atual && atual.motivo) || '';
	if (motivo.length > 255) problemas.push('Motivo: no máximo 255 caracteres.');
	if (!problemas.length) {
		const [sobre] = await consultar(`SELECT ID id, DATE_FORMAT(INICIO, '%Y-%m-%d') inicio, DATE_FORMAT(FIM, '%Y-%m-%d') fim FROM ${PUB()}.colaborador_ausencia
			WHERE COLABORADOR_ID = :colaborador AND INICIO <= :fim AND FIM >= :inicio AND ID <> :id LIMIT 1`, { colaborador, inicio, fim, id: atual ? atual.id : 0 });
		if (sobre) problemas.push(`Já existe uma ausência deste colaborador de ${dataBr(sobre.inicio)} a ${dataBr(sobre.fim)}, que se sobrepõe a este período. Altere essa ausência.`);
	}
	return { problemas, dados: { COLABORADOR_ID: colaborador, INICIO: inicio, FIM: fim, TIPO: tipo, MINUTOS_DIA: diaInteiro ? null : m, MOTIVO: motivo } };
}

const descricaoAus = (a) => `${a.nome_colaborador}: ${TIPOS[a.tipo] || ''} ${a.inicio === a.fim ? `em ${dataBr(a.inicio)}` : `de ${dataBr(a.inicio)} a ${dataBr(a.fim)}`}`;

/** POST /colaborador_jornada/ausencia */
module.exports.criarAusencia = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO.alterar, req.userId))) return semPermissao(res, 'cadastrar ausências da equipe', PERMISSAO.alterar);
		const { problemas, dados } = await montarAus(req.body || {}, null);
		if (problemas.length) return corrija(res, problemas);
		const colunas = Object.keys(dados);
		const [id] = await executar(`INSERT INTO ${PUB()}.colaborador_ausencia (${colunas.join(', ')}, USUARIO_ID, DATA_CADASTRO) VALUES (${colunas.map((c) => `:${c}`).join(', ')}, :usuario, :agora)`,
			{ ...dados, usuario: n(req.userId), agora: agora() }, undefined, QueryTypes.INSERT);
		const nova = await carregarAus(id);
		await auditoria.registrar(req, { ...LOG_AUS, registroId: id, acao: 'I', depois: paraLogAus(nova), descricao: descricaoAus(nova) });
		res.status(201).json({ message: 'Ausência gravada.', data: nova });
	} catch (erro) {
		console.error('Erro ao gravar a ausência:', erro);
		res.status(500).json({ message: 'Erro ao gravar a ausência. Nada foi gravado.' });
	}
};

/** PUT /colaborador_jornada/ausencia/:id */
module.exports.alterarAusencia = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO.alterar, req.userId))) return semPermissao(res, 'alterar ausências da equipe', PERMISSAO.alterar);
		const id = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const atual = await carregarAus(id);
		if (!atual) return res.status(404).json({ message: `Ausência ${req.params.id} não encontrada.` });
		const { problemas, dados } = await montarAus(req.body || {}, atual);
		if (problemas.length) return corrija(res, problemas);
		await executar(`UPDATE ${PUB()}.colaborador_ausencia SET ${Object.keys(dados).map((c) => `${c} = :${c}`).join(', ')}, ALTERADO_POR = :usuario, DATA_ALTERACAO = :agora WHERE ID = :id`,
			{ ...dados, usuario: n(req.userId), agora: agora(), id });
		const nova = await carregarAus(id);
		await auditoria.registrar(req, { ...LOG_AUS, registroId: id, acao: 'A', antes: paraLogAus(atual), depois: paraLogAus(nova), descricao: descricaoAus(nova) });
		res.json({ message: 'Ausência alterada.', data: nova });
	} catch (erro) {
		console.error('Erro ao alterar a ausência:', erro);
		res.status(500).json({ message: 'Erro ao alterar a ausência. Nada foi gravado.' });
	}
};

/** DELETE /colaborador_jornada/ausencia/:id */
module.exports.excluirAusencia = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO.alterar, req.userId))) return semPermissao(res, 'excluir ausências da equipe', PERMISSAO.alterar);
		const id = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const atual = await carregarAus(id);
		if (!atual) return res.status(404).json({ message: `Ausência ${req.params.id} não encontrada.` });
		await executar(`DELETE FROM ${PUB()}.colaborador_ausencia WHERE ID = :id`, { id }, undefined, QueryTypes.DELETE);
		await auditoria.registrar(req, { ...LOG_AUS, registroId: id, acao: 'E', antes: paraLogAus(atual), descricao: descricaoAus(atual) });
		res.json({ message: 'Ausência excluída.' });
	} catch (erro) {
		console.error('Erro ao excluir a ausência:', erro);
		res.status(500).json({ message: 'Erro ao excluir a ausência. Nada foi excluído.' });
	}
};

/** GET /colaborador_jornada/empresas — empresas para "Feriados da empresa" (todas: a jornada não é restrita por filial). */
module.exports.empresas = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO.consultar, req.userId))) return semPermissao(res, 'consultar a capacidade da equipe', PERMISSAO.consultar);
		const linhas = await consultar(`SELECT e.FILIAL filial, COALESCE(NULLIF(TRIM(e.DESCRICAO_MULTIEMPRESA), ''), e.NOME_FANTASIA, e.RAZAO_SOCIAL, '') nome, IFNULL(e.CIDADE, '') cidade
			FROM ${PRI()}.empresas e ORDER BY e.FILIAL`);
		res.json(linhas.map((l) => ({ ...l, filial: Number(l.filial) })));
	} catch (erro) {
		console.error('Erro ao listar as empresas:', erro);
		res.status(500).json({ message: 'Erro ao listar as empresas.' });
	}
};

module.exports._interno = { minutos, resumo, montar, montarAus, PERMISSAO, LOG, LOG_AUS };
