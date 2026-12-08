const b = require('../baixa/banco');
const cat = require('./catalogo');
const consulta = require('./consulta');
const regras = require('./regras');

/*
 * Gravação do controle de férias (u_cadastroFerias.pas, uFolhaFerias.pas e u_consultaFerias.pas do desktop), numa
 * transação com o colaborador travado (dois lançamentos do mesmo colaborador ao mesmo tempo não passam juntos).
 *
 * Como o desktop:
 *   - com gozo, zera o contador de avisos de vencimento do colaborador (ULT_AVISO_FERIAS);
 *   - grava as últimas férias no cadastro do colaborador (ULT_FERIAS_INICIO/FIM);
 *   - com o período completo, cria o próximo período aquisitivo quando o usuário pede.
 * Correções (docs/ferias/01_levantamento.md):
 *   - recusa gozo que cruza com outro do colaborador, período aquisitivo que cruza com outro e mais de 30 dias
 *     (gozo + abono) no mesmo período aquisitivo (o desktop só recusava o mesmo início ou fim de gozo);
 *   - a situação vale para o período aquisitivo inteiro e é recalculada em todos os lançamentos dele;
 *   - as últimas férias do cadastro só mudam quando o gozo é o mais recente (o desktop gravava só na inclusão);
 *   - o próximo período nasce com a data limite certa (o desktop somava 23 meses ao período anterior) e não é
 *     criado de novo se já existe.
 */

class ErroFerias extends Error {
	constructor(status, mensagem, erros) {
		super(mensagem);
		this.status = status;
		this.erros = erros || [mensagem];
	}
}

const n = (v) => Number(v) || 0;
const VAZIA = regras.VAZIA;
const br = regras.br;
const ou = (v) => v || VAZIA;

const COLUNAS = {
	ID_COLABORADOR: 'colaborador', DATA_AQUISICAO_INICIAL: 'aquisicao_inicial', DATA_AQUISICAO_FINAL: 'aquisicao_final', DATA_LIMITE: 'data_limite',
	DATA_FERIAS_INICIAL: 'ferias_inicial', DATA_FERIAS_FINAL: 'ferias_final', DIAS_FERIAS: 'dias_ferias', SITUACAO_FERIAS: 'situacao',
	DATA_ABONO_INICIAL: 'abono_inicial', DATA_ABONO_FINAL: 'abono_final',
};

/** Valores para o SQL: datas vazias como '0000-00-00'. */
function valoresSql(d) {
	const v = {};
	for (const [coluna, campo] of Object.entries(COLUNAS)) v[coluna] = typeof d[campo] === 'number' ? d[campo] : ou(d[campo]);
	return v;
}

/** Colaborador travado na transação, ou erro 422. */
async function travarColaborador(codigo, t) {
	const [c] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome, ATIVO AS ativo,
			IF(DATA_DEMISSAO > '1900-01-01', 'S', 'N') AS desligado, DATE_FORMAT(IF(ULT_FERIAS_INICIO > '1900-01-01', ULT_FERIAS_INICIO, NULL), '%Y-%m-%d') AS ult_inicio
		FROM ${cat.PUB()}.cad_vend WHERE CODIGO = :codigo FOR UPDATE`, { codigo: n(codigo) }, t);
	if (!c) throw new ErroFerias(422, `O colaborador ${codigo} não existe.`);
	return { ...c, codigo: n(c.codigo), ativo: c.ativo === 'S' && c.desligado !== 'S' };
}

const cruzam = (i1, f1, i2, f2) => !!(i1 && f1 && i2 && f2 && i1 <= f2 && f1 >= i2);

/** Conflitos com os outros lançamentos do colaborador; devolve a lista de erros. */
function conflitos(d, outros) {
	const erros = [];
	const mesmoPeriodo = outros.filter((p) => p.aquisicao_inicial === d.aquisicao_inicial);
	const outroPeriodo = outros.find((p) => p.aquisicao_inicial !== d.aquisicao_inicial
		&& cruzam(p.aquisicao_inicial, p.aquisicao_final, d.aquisicao_inicial, d.aquisicao_final));
	if (outroPeriodo) {
		erros.push(`O período aquisitivo de ${br(d.aquisicao_inicial)} a ${br(d.aquisicao_final)} cruza com o do lançamento ${outroPeriodo.codigo} (${br(outroPeriodo.aquisicao_inicial)} a ${br(outroPeriodo.aquisicao_final)}).`);
	}
	if (!d.ferias_inicial) {
		const semGozo = mesmoPeriodo.find((p) => !p.ferias_inicial);
		if (semGozo) erros.push(`O lançamento ${semGozo.codigo} já tem este período aquisitivo sem gozo marcado: altere ele para marcar as férias.`);
	} else {
		const gozo = outros.find((p) => cruzam(p.ferias_inicial, p.ferias_final, d.ferias_inicial, d.ferias_final));
		if (gozo) erros.push(`O gozo de ${br(d.ferias_inicial)} a ${br(d.ferias_final)} cruza com o do lançamento ${gozo.codigo} (${br(gozo.ferias_inicial)} a ${br(gozo.ferias_final)}).`);
	}
	const usados = consulta.diasUsados(mesmoPeriodo, d.aquisicao_inicial);
	if (usados + d.dias_ferias + d.dias_abono > regras.DIAS_FERIAS) {
		const restam = Math.max(regras.DIAS_FERIAS - usados, 0);
		erros.push(`Este período aquisitivo já tem ${usados} dia${usados === 1 ? '' : 's'} de gozo e abono em outros lançamentos; restam ${restam}.`);
	}
	return erros;
}

/** Recalcula a situação de todos os lançamentos de um período aquisitivo do colaborador (pelo total de dias usados). */
async function recalcularSituacao(colaborador, aquisicaoInicial, t) {
	if (!colaborador || !aquisicaoInicial) return;
	await b.executar(`UPDATE ${cat.FIN()}.folha_ferias F
		JOIN (SELECT COALESCE(SUM(X.DIAS_FERIAS +${cat.DIAS_ABONO.replace(/F\./g, 'X.')}), 0) AS usados FROM ${cat.FIN()}.folha_ferias X
			WHERE X.ID_COLABORADOR = :colaborador AND X.DATA_AQUISICAO_INICIAL = :inicial) S
		SET F.SITUACAO_FERIAS = IF(S.usados >= ${regras.DIAS_FERIAS}, 'T', IF(S.usados > 0, 'P', 'A'))
		WHERE F.ID_COLABORADOR = :colaborador AND F.DATA_AQUISICAO_INICIAL = :inicial`, { colaborador, inicial: aquisicaoInicial }, t);
}

/** Cria o próximo período aquisitivo (sem gozo) se ainda não existe; devolve o código ou 0. */
async function criarProximoPeriodo(colaborador, aquisicaoInicial, periodos, prazoAviso, t) {
	const p = regras.proximoPeriodo(aquisicaoInicial);
	if (periodos.some((x) => x.aquisicao_inicial === p.inicial || cruzam(x.aquisicao_inicial, x.aquisicao_final, p.inicial, p.final))) return 0;
	return b.inserir(`INSERT INTO ${cat.FIN()}.folha_ferias
		(ID_COLABORADOR, DATA_AQUISICAO_INICIAL, DATA_AQUISICAO_FINAL, DATA_LIMITE, DATA_FERIAS_INICIAL, DATA_FERIAS_FINAL, DIAS_FERIAS, SITUACAO_FERIAS,
			DATA_ABONO_INICIAL, DATA_ABONO_FINAL, ULT_AVISO_FERIAS)
		VALUES (:colaborador, :inicial, :final, :limite, '${VAZIA}', '${VAZIA}', 0, 'A', '${VAZIA}', '${VAZIA}', :aviso)`,
	{ colaborador, inicial: p.inicial, final: p.final, limite: p.limite, aviso: Math.min(Math.max(n(prazoAviso), 0), 99) }, t);
}

/**
 * Inclui (codigo = 0) ou altera um lançamento. Devolve { codigo, antes, depois, proximo, ultimas_ferias, logs }.
 * `opcoes.prazoAviso` = parâmetro PRAZO_DIAS_AVISO_FERIAS (contador do próximo período, como o desktop).
 */
async function salvar(entrada, acesso, codigo = 0, { prazoAviso = 0, transaction = null } = {}) {
	const d = regras.normalizar(entrada);
	const erros = regras.validar(d);
	if (erros.length) throw new ErroFerias(422, erros.length > 1 ? 'Confira os dados das férias.' : erros[0], erros);

	return b.emTransacao(transaction, async (t) => {
		let antes = null;
		if (codigo) {
			const [existe] = await b.consultar(`SELECT ID FROM ${cat.FIN()}.folha_ferias WHERE ID = :codigo FOR UPDATE`, { codigo: n(codigo) }, t);
			antes = existe ? await consulta.cabecalho(codigo, acesso, t) : null;
			if (!antes) throw new ErroFerias(404, `O lançamento de férias ${codigo} não foi encontrado.`);
		}
		const colab = await travarColaborador(d.colaborador, t);
		if (!colab.ativo && (!antes || antes.colaborador !== colab.codigo)) {
			throw new ErroFerias(422, `O colaborador ${colab.codigo} - ${colab.nome} está inativo ou desligado.`);
		}
		const periodos = await consulta.periodosDoColaborador(colab.codigo, t);
		const outros = periodos.filter((p) => p.codigo !== n(codigo));
		const recusas = conflitos(d, outros);
		if (recusas.length) throw new ErroFerias(409, recusas.length > 1 ? 'As férias cruzam com outros lançamentos do colaborador.' : recusas[0], recusas);

		const usados = consulta.diasUsados(outros, d.aquisicao_inicial) + d.dias_ferias + d.dias_abono;
		const valores = valoresSql({ ...d, situacao: regras.situacao(usados) });
		let id = n(codigo);
		if (id) {
			await b.executar(`UPDATE ${cat.FIN()}.folha_ferias SET ${Object.keys(valores).map((c) => `${c} = :${c}`).join(', ')} WHERE ID = :id`, { ...valores, id }, t);
		} else {
			id = await b.inserir(`INSERT INTO ${cat.FIN()}.folha_ferias (${Object.keys(valores).join(', ')}) VALUES (${Object.keys(valores).map((c) => `:${c}`).join(', ')})`, valores, t);
		}
		await recalcularSituacao(colab.codigo, d.aquisicao_inicial, t);
		if (antes && (antes.colaborador !== colab.codigo || antes.aquisicao_inicial !== d.aquisicao_inicial)) {
			await recalcularSituacao(antes.colaborador, antes.aquisicao_inicial, t);
		}

		const logs = [[antes ? '2' : '1', `Férias do colaborador: ${colab.nome} foi ${antes ? 'alterado' : 'cadastrado'}`]];
		let ultimasFerias = false;
		if (d.dias_ferias > 0) {
			await b.executar(`UPDATE ${cat.FIN()}.folha_ferias SET ULT_AVISO_FERIAS = 0 WHERE ID_COLABORADOR = :colaborador`, { colaborador: colab.codigo }, t);
			if (!colab.ult_inicio || d.ferias_inicial >= colab.ult_inicio) {
				await b.executar(`UPDATE ${cat.PUB()}.cad_vend SET ULT_FERIAS_INICIO = :inicio, ULT_FERIAS_FIM = :fim WHERE CODIGO = :colaborador`,
					{ inicio: d.ferias_inicial, fim: d.ferias_final, colaborador: colab.codigo }, t);
				ultimasFerias = true;
			}
		}
		let proximo = null;
		if (d.proximo_periodo && usados >= regras.DIAS_FERIAS) {
			const novo = await criarProximoPeriodo(colab.codigo, d.aquisicao_inicial, periodos, prazoAviso, t);
			if (novo) {
				proximo = { codigo: novo, ...regras.proximoPeriodo(d.aquisicao_inicial) };
				logs.push(['1', `Férias do colaborador: ${colab.nome} foi cadastrado. Novo período aquisitivo (${br(proximo.inicial)} a ${br(proximo.final)}) após informar o período de férias`]);
			}
		}
		const depois = await consulta.cabecalho(id, acesso, t);
		return { codigo: id, antes, depois, proximo, ultimas_ferias: ultimasFerias, logs };
	});
}

/** Exclui os lançamentos (tudo ou nada) e recalcula a situação dos períodos afetados. Devolve os excluídos e os logs. */
async function excluir(codigos, acesso, transaction = null) {
	const lista = [...new Set(codigos.map(n).filter((c) => c > 0))];
	if (!lista.length) throw new ErroFerias(422, 'Nenhum lançamento de férias selecionado.');
	return b.emTransacao(transaction, async (t) => {
		const travados = await b.consultar(`SELECT ID FROM ${cat.FIN()}.folha_ferias WHERE ID IN (:lista) FOR UPDATE`, { lista }, t);
		const faltam = lista.filter((c) => !travados.some((x) => n(x.ID) === c));
		if (faltam.length) throw new ErroFerias(404, `Lançamento de férias não encontrado: ${faltam.join(', ')}. Nenhum foi excluído.`);
		const lidos = [];
		for (const c of lista) lidos.push(await consulta.cabecalho(c, acesso, t));
		await b.executar(`DELETE FROM ${cat.FIN()}.folha_ferias WHERE ID IN (:lista)`, { lista }, t);
		const periodos = new Map(lidos.map((f) => [`${f.colaborador}|${f.aquisicao_inicial}`, f]));
		for (const f of periodos.values()) await recalcularSituacao(f.colaborador, f.aquisicao_inicial, t);
		return { excluidos: lidos, logs: lidos.map((f) => ['3', `Férias do colaborador ${f.colaborador_nome} foi excluído`]) };
	});
}

module.exports = { ErroFerias, conflitos, recalcularSituacao, salvar, excluir };
