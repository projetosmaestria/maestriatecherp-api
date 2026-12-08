const { QueryTypes } = require('sequelize');
const db = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const cronograma = require('../../utils/cronograma');
const capacidadeEquipe = require('../../utils/capacidade_equipe');
const T = require('./projeto_tarefa')._interno;

/*
 * Projetos > Horas > Carga de trabalho (gestão de projetos, etapa 5, decisões 10 a 12 em
 * docs/projetos/gestao_projetos_decisoes.md): pessoa × semana (ou dia), somando todos os projetos.
 *   GET /projeto_carga?inicio&fim&escala=semana|dia&colaborador&empresa&projeto   a grade com capacidade e carga
 *   GET /projeto_carga/detalhe?colaborador&inicio&fim                             as tarefas da pessoa no período
 *   GET /projeto_carga/empresas                                                    empresas (liberadas) do filtro
 * Carga = horas que faltam (previstas − apontadas) espalhadas de hoje até o prazo (utils/capacidade_equipe.js); por
 * isso a capacidade também só conta de hoje em diante (na semana atual, os dias que já passaram ficam fora da conta).
 * Consulta com 1047.01 (decisão 11). As tarefas dos projetos que o usuário não vê (regra da etapa 1: 1045.07, ou
 * participante do projeto) entram somadas como "Outros projetos", sem o nome.
 */

const PERMISSAO = '1047.01';
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Gerenciamento de Projeto &gt; Cadastro &gt; 1047 - Custo e capacidade da equipe';
const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');
const consultar = (sql, replacements = {}) => db.query(sql, { replacements, type: QueryTypes.SELECT });
const { paraDia, paraData } = cronograma;
const LIMITE_DIAS = { semana: 371, dia: 93 };

const semPermissao = (res) => res.status(403).json({
	message: `Você não tem permissão para consultar a carga de trabalho da equipe.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar Consultar (1047.01)</small>`,
});
const erro500 = (res, erro, texto) => { console.error(`${texto}:`, erro); return res.status(500).json({ message: `${texto}.` }); };

const dataValida = (v) => {
	const s = String(v || '').slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(s) && s > '1900-01-01' && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s ? s : null;
};
/** Segunda-feira da semana da data (número de dia). */
const segunda = (d) => d - ((new Date(d * 86400000).getUTCDay() + 6) % 7);
const codigos = (v) => [...new Set(String(v || '').split(',').map((c) => Number(helper.verificarDecodificarPk(c.trim()))).filter((c) => Number.isInteger(c) && c > 0))];

/** Período e colunas: semana (segunda a domingo; padrão 8 semanas a partir da atual) ou dia. */
function periodo(q) {
	const escala = q.escala === 'dia' ? 'dia' : 'semana';
	const hoje = capacidadeEquipe.hojeSP();
	let a = paraDia(dataValida(q.inicio) || hoje);
	if (escala === 'semana') a = segunda(a);
	let b = dataValida(q.fim) ? paraDia(dataValida(q.fim)) : (escala === 'semana' ? a + 8 * 7 - 1 : a + 13);
	if (b < a) b = a;
	if (escala === 'semana') b = segunda(b) + 6;
	if (b - a + 1 > LIMITE_DIAS[escala]) b = escala === 'semana' ? a + 53 * 7 - 1 : a + LIMITE_DIAS.dia - 1;
	const colunas = [];
	const passo = escala === 'semana' ? 7 : 1;
	for (let d = a; d <= b; d += passo) colunas.push({ inicio: paraData(d), fim: paraData(d + passo - 1) });
	return { escala, inicio: paraData(a), fim: paraData(b), hoje, colunas };
}

/** Projetos visíveis ao usuário: null (todos) ou Set dos códigos. */
async function projetosVisiveis(req) {
	const ac = await T.acesso(req);
	if (ac.todos) return null;
	const linhas = await consultar(`SELECT p.ID_PROJETO id FROM ${PUB()}.projeto p WHERE ${T.condicaoProjetosVisiveis('p.ID_PROJETO')}`, { eu: ac.eu });
	return new Set(linhas.map((l) => Number(l.id)));
}

/**
 * Pessoas da grade: quem tem jornada cadastrada ou tarefa aberta com horas (responsável ou auxiliar), só os
 * colaboradores ativos, com os filtros de colaborador, empresa (dos feriados da jornada) e projeto (quem está nas
 * tarefas dele).
 */
async function pessoas(q, per) {
	const repl = { inicio: per.inicio, fim: per.fim, hoje: per.hoje };
	const filtros = [];
	const colab = codigos(q.colaborador);
	if (colab.length) { filtros.push('v.CODIGO IN (:colab)'); repl.colab = colab; }
	const empresa = Number(q.empresa) || 0;
	if (empresa) { filtros.push(`EXISTS (SELECT 1 FROM ${PUB()}.colaborador_jornada j WHERE j.COLABORADOR_ID = v.CODIGO AND j.EMPRESA_FERIADOS = :empresa)`); repl.empresa = empresa; }
	const projeto = Number(helper.verificarDecodificarPk(q.projeto)) || 0;
	if (projeto) {
		filtros.push(`v.CODIGO IN (SELECT t.RESPONSAVEL_ID FROM ${PUB()}.projeto_tarefa t WHERE t.PROJETO_ID = :projeto
			UNION SELECT pp.COLABORADOR_ID FROM ${PUB()}.projeto_tarefa_pessoa pp JOIN ${PUB()}.projeto_tarefa t ON t.ID = pp.TAREFA_ID WHERE t.PROJETO_ID = :projeto AND pp.PAPEL = 'A')`);
		repl.projeto = projeto;
	}
	// Tarefas abertas com horas que podem cair no período (as atrasadas caem em hoje)
	const abertas = `t.TIPO = 'T' AND t.SITUACAO IN ('A','E','I','R') AND t.HORAS_PREVISTAS > 0 AND t.FIM_PREVISTO IS NOT NULL
		AND COALESCE(t.INICIO_PREVISTO, t.FIM_PREVISTO) <= :fim AND (t.FIM_PREVISTO >= :inicio OR t.FIM_PREVISTO < :hoje)
		AND ${await capacidadeEquipe.condicaoProjetosDaCarga('t.PROJETO_ID')}`;
	return consultar(`SELECT v.CODIGO codigo, COALESCE(NULLIF(TRIM(v.NOME), ''), TRIM(v.APELIDO)) nome,
			(SELECT j.EMPRESA_FERIADOS FROM ${PUB()}.colaborador_jornada j WHERE j.COLABORADOR_ID = v.CODIGO) empresa,
			IF(EXISTS (SELECT 1 FROM ${PUB()}.colaborador_jornada j WHERE j.COLABORADOR_ID = v.CODIGO), 'S', 'N') tem_jornada
		FROM ${PUB()}.cad_vend v
		WHERE v.ATIVO = 'S' AND v.CODIGO IN (
			SELECT j.COLABORADOR_ID FROM ${PUB()}.colaborador_jornada j
			UNION SELECT t.RESPONSAVEL_ID FROM ${PUB()}.projeto_tarefa t WHERE ${abertas}
			UNION SELECT pp.COLABORADOR_ID FROM ${PUB()}.projeto_tarefa_pessoa pp JOIN ${PUB()}.projeto_tarefa t ON t.ID = pp.TAREFA_ID WHERE pp.PAPEL = 'A' AND ${abertas})
		${filtros.length ? `AND ${filtros.join(' AND ')}` : ''}
		ORDER BY nome`, repl);
}

/** GET /projeto_carga */
module.exports.index = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO, req.userId))) return semPermissao(res);
		const q = req.query;
		const per = periodo(q);
		const projeto = Number(helper.verificarDecodificarPk(q.projeto)) || 0;
		const visiveis = await projetosVisiveis(req);
		if (projeto && visiveis && !visiveis.has(projeto)) return res.status(404).json({ message: `Projeto ${q.projeto} não encontrado (ou você não participa dele).` });
		const lista = await pessoas(q, per);
		const ids = lista.map((p) => Number(p.codigo));
		const [cap, carga] = await Promise.all([
			capacidadeEquipe.capacidade(ids, per.inicio, per.fim),
			capacidadeEquipe.cargaDetalhada(ids, per.inicio, per.fim, { hoje: per.hoje }),
		]);
		const totais = per.colunas.map(() => ({ capacidade: 0, carga: 0 }));
		const geral = { capacidade: 0, carga: 0, atrasadas: 0, acima: 0 };
		const resultado = lista.map((p) => {
			const c = Number(p.codigo);
			const capDias = cap.get(c) || new Map();
			const cargaDias = carga.dias.get(c) || new Map();
			const total = { capacidade: 0, carga: 0 };
			const celulas = per.colunas.map((col, i) => {
				const cel = { capacidade: 0, jornada: 0, carga: 0, atrasadas: 0, tarefas: 0, ausencia: false, motivos: [] };
				const tarefas = new Set();
				const atrasadas = new Set();
				let diasAusente = 0;
				let diasJornada = 0;
				let diasPassados = 0;
				for (let d = paraDia(col.inicio); d <= paraDia(col.fim); d++) {
					const data = paraData(d);
					// Dias antes de hoje não têm carga (só o que falta, de hoje em diante): a capacidade deles também não conta
					if (data < per.hoje) { diasPassados++; continue; }
					const k = capDias.get(data) || { minutos: 0, jornada: 0, motivo: '' };
					cel.capacidade += k.minutos;
					cel.jornada += k.jornada;
					if (k.jornada > 0) diasJornada++;
					if (k.jornada > 0 && k.minutos === 0) diasAusente++;
					if (k.motivo && !cel.motivos.includes(k.motivo)) cel.motivos.push(k.motivo);
					const g = cargaDias.get(data);
					if (g) {
						cel.carga += g.minutos;
						g.tarefas.forEach((x) => { tarefas.add(x.id); if (x.atrasada) atrasadas.add(x.id); });
					}
				}
				cel.passado = diasPassados === paraDia(col.fim) - paraDia(col.inicio) + 1;
				cel.tarefas = tarefas.size;
				cel.atrasadas = atrasadas.size;
				// Cinza só quando a ausência, as férias ou o feriado tomam todos os dias de expediente da coluna
				cel.ausencia = diasJornada > 0 && diasAusente === diasJornada;
				cel.percentual = cel.capacidade > 0 ? Math.round((cel.carga / cel.capacidade) * 100) : null;
				total.capacidade += cel.capacidade;
				total.carga += cel.carga;
				totais[i].capacidade += cel.capacidade;
				totais[i].carga += cel.carga;
				if (cel.capacidade > 0 ? cel.carga > cel.capacidade : cel.carga > 0) geral.acima++;
				return cel;
			});
			const atrasadas = new Set(carga.partes.filter((x) => x.colaborador === c && x.atrasada).map((x) => x.tarefa)).size;
			geral.capacidade += total.capacidade;
			geral.carga += total.carga;
			geral.atrasadas += atrasadas;
			total.percentual = total.capacidade > 0 ? Math.round((total.carga / total.capacidade) * 100) : null;
			return { codigo: c, nome: p.nome || `Colaborador ${c}`, empresa: Number(p.empresa) || null, jornada_padrao: p.tem_jornada !== 'S', atrasadas, total, celulas };
		});
		totais.forEach((t) => { t.percentual = t.capacidade > 0 ? Math.round((t.carga / t.capacidade) * 100) : null; });
		geral.percentual = geral.capacidade > 0 ? Math.round((geral.carga / geral.capacidade) * 100) : null;
		res.json({ periodo: { inicio: per.inicio, fim: per.fim, hoje: per.hoje, escala: per.escala }, colunas: per.colunas, pessoas: resultado, totais, total: geral });
	} catch (erro) {
		return erro500(res, erro, 'Erro ao calcular a carga de trabalho');
	}
};

/** GET /projeto_carga/detalhe?colaborador&inicio&fim — tarefas da pessoa no período (horas que faltam nele). */
module.exports.detalhe = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO, req.userId))) return semPermissao(res);
		const c = codigos(req.query.colaborador)[0];
		const inicio = dataValida(req.query.inicio);
		let fim = dataValida(req.query.fim) || inicio;
		if (!c || !inicio) return res.status(422).json({ message: 'Informe o colaborador e o período.' });
		if (fim < inicio) fim = inicio;
		if (paraDia(fim) - paraDia(inicio) > LIMITE_DIAS.semana) fim = paraData(paraDia(inicio) + LIMITE_DIAS.semana);
		const [pessoa] = await consultar(`SELECT v.CODIGO codigo, COALESCE(NULLIF(TRIM(v.NOME), ''), TRIM(v.APELIDO)) nome FROM ${PUB()}.cad_vend v WHERE v.CODIGO = :c`, { c });
		if (!pessoa) return res.status(404).json({ message: `Colaborador ${c} não encontrado.` });
		const hoje = capacidadeEquipe.hojeSP();
		const [cap, carga, visiveis] = await Promise.all([
			capacidadeEquipe.capacidade([c], inicio, fim),
			capacidadeEquipe.cargaDetalhada([c], inicio, fim, { hoje }),
			projetosVisiveis(req),
		]);
		// Minutos de cada tarefa no período
		const noPeriodo = new Map();
		for (const [data, dia] of carga.dias.get(c) || new Map()) {
			if (data < inicio || data > fim) continue;
			for (const x of dia.tarefas) noPeriodo.set(x.id, (noPeriodo.get(x.id) || 0) + x.minutos);
		}
		const partes = carga.partes.filter((p) => p.colaborador === c && noPeriodo.has(p.tarefa));
		const vistas = partes.filter((p) => !visiveis || visiveis.has(p.projeto_id));
		const outras = partes.filter((p) => visiveis && !visiveis.has(p.projeto_id));
		const info = vistas.length ? await consultar(`SELECT t.ID id, TRIM(t.TITULO) titulo, t.SITUACAO situacao, t.PROJETO_ID projeto_id, TRIM(p.DESCRICAO) nome_projeto,
				(SELECT TRIM(m.TITULO) FROM ${PUB()}.projeto_tarefa m WHERE m.ID = t.PAI_ID) titulo_mae
			FROM ${PUB()}.projeto_tarefa t LEFT JOIN ${PUB()}.projeto p ON p.ID_PROJETO = t.PROJETO_ID WHERE t.ID IN (:ids)`, { ids: vistas.map((p) => p.tarefa) }) : [];
		const porId = new Map(info.map((i) => [Number(i.id), i]));
		const tarefas = vistas.map((p) => {
			const i = porId.get(p.tarefa) || {};
			return {
				id: p.tarefa, titulo: i.titulo || `Tarefa ${p.tarefa}`, titulo_mae: i.titulo_mae || null, situacao: i.situacao || null,
				projeto_id: p.projeto_id, nome_projeto: i.nome_projeto || `Projeto ${p.projeto_id}`, papel: p.papel,
				minutos_periodo: Math.round(noPeriodo.get(p.tarefa) || 0), faltam: p.faltam, prazo: p.prazo, atrasada: p.atrasada,
			};
		}).sort((a, b) => (b.atrasada - a.atrasada) || String(a.prazo).localeCompare(String(b.prazo)) || b.minutos_periodo - a.minutos_periodo);
		const outros = outras.length ? {
			minutos_periodo: Math.round(outras.reduce((s, p) => s + (noPeriodo.get(p.tarefa) || 0), 0)),
			tarefas: outras.length,
			projetos: new Set(outras.map((p) => p.projeto_id)).size,
			atrasadas: outras.filter((p) => p.atrasada).length,
		} : null;
		const dias = [];
		let capacidadeTotal = 0;
		for (const [data, k] of cap.get(c) || new Map()) {
			if (data < hoje) continue;
			capacidadeTotal += k.minutos;
			if (k.motivo) dias.push({ data, motivo: k.motivo, capacidade: k.minutos, jornada: k.jornada });
		}
		const cargaTotal = Math.round([...noPeriodo.values()].reduce((s, m) => s + m, 0));
		res.json({ colaborador: { codigo: c, nome: pessoa.nome }, periodo: { inicio, fim, hoje }, capacidade: capacidadeTotal, carga: cargaTotal, tarefas, outros, ausencias: dias });
	} catch (erro) {
		return erro500(res, erro, 'Erro ao listar as tarefas da carga');
	}
};

/** GET /projeto_carga/empresas — empresas liberadas ao usuário (filtro dos feriados da jornada). */
module.exports.empresas = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO, req.userId))) return semPermissao(res);
		const linhas = await consultar(`SELECT e.FILIAL filial, COALESCE(NULLIF(TRIM(e.DESCRICAO_MULTIEMPRESA), ''), e.NOME_FANTASIA, e.RAZAO_SOCIAL, '') nome
			FROM ${PRI()}.empresas e WHERE 1 = 1${await filiais.condicao(req, 'e.FILIAL')} ORDER BY e.FILIAL`);
		res.json(linhas.map((l) => ({ filial: Number(l.filial), nome: String(l.nome || '').trim() })));
	} catch (erro) {
		return erro500(res, erro, 'Erro ao listar as empresas');
	}
};

module.exports._interno = { periodo, segunda };
