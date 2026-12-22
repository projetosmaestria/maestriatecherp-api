const b = require('../../baixa/banco');
const consulta = require('../consulta');
const sistemas = require('../../sistema_folha');
const { ErroHolerite, competencia: lerCompetencia } = require('../regras');
const leitores = require('./leitores');
const regras = require('./regras');

/*
 * Importação dos holerites do arquivo da folha (TfrmPlanilhaVencDesc do desktop, FINANCEIRO/PlanilhaVencDesc.pas):
 *
 *   opcoes()                       sistemas de folha com layout
 *   analisar(pedido)               lê o arquivo e decide a situação de cada funcionário (não grava)
 *   importar(pedido, conferencia)  refaz a análise dentro da transação e grava, tudo ou nada
 *
 * O desktop apagava os holerites da competência cadastrados no dia, inclusive os digitados, e gravava sem transação.
 */

const NOMES = { dominio: 'Domínio', pholha: 'Pholha', questor: 'Questor' };
const n = (v) => Number(v) || 0;
const texto = (v) => String(v ?? '').trim();

async function sistemasComLayout(t = null) {
	const existe = await b.consultar(`SHOW TABLES FROM ${b.FIN()} LIKE 'sistema_folha'`, {}, t);
	if (!existe.length) throw new ErroHolerite(409, 'O banco desta empresa não tem o cadastro de sistemas de folha. Atualize o banco pelo MaestriaTech desktop e tente de novo.');
	const linhas = await b.consultar(`SELECT ID codigo, IFNULL(DESCRICAO, '') descricao FROM ${b.FIN()}.sistema_folha ORDER BY DESCRICAO, ID`, {}, t);
	return linhas.map((l) => ({ codigo: n(l.codigo), descricao: texto(l.descricao), layout: sistemas.layoutDe(l.descricao) })).filter((s) => s.layout);
}

async function opcoes() {
	await consulta.estrutura();
	return { sistemas: (await sistemasComLayout()).map((s) => ({ ...s, layout_nome: NOMES[s.layout] })), tamanho_maximo: regras.TAMANHO_ARQUIVO };
}

async function colaboradores(t) {
	const linhas = await b.consultar(`SELECT CODIGO codigo, IFNULL(NOME, '') nome, IFNULL(CPF, '') cpf, IFNULL(NUM_REGISTRO, '') registro,
		IFNULL(CTPS_NUM, '') ctps, IFNULL(CTPS_SERIE, '') serie, IF(IFNULL(ATIVO, 'S') = 'N', 0, 1) ativo FROM ${b.PUB()}.cad_vend ORDER BY CODIGO`, {}, t);
	return linhas.map((l) => ({ codigo: n(l.codigo), nome: texto(l.nome), cpf: texto(l.cpf), registro: texto(l.registro), ctps: texto(l.ctps), serie: texto(l.serie), ativo: n(l.ativo) === 1 }));
}

/** Códigos do sistema de folha ligados aos vencimentos/descontos (só os do sistema escolhido; o desktop não filtrava no Pholha). */
async function referenciasDe(sistema, t) {
	const existe = await b.consultar(`SHOW TABLES FROM ${b.FIN()} LIKE 'itens_planilhaholerit'`, {}, t);
	if (!existe.length) return [];
	const linhas = await b.consultar(`SELECT i.CODIGO codigo, c.CODIGO evento, IFNULL(c.DESCRICAO, '') descricao, IF(c.VENC_DESC = 'D', 'D', 'V') tipo
		FROM ${b.FIN()}.itens_planilhaholerit i INNER JOIN ${b.FIN()}.cad_venc_desc c ON c.CODIGO = i.VENC_DESC_ID
		WHERE i.SISTEMA_FOLHA_ID = :sistema ORDER BY c.CODIGO, i.ID`, { sistema }, t);
	return linhas.map((l) => ({ codigo: texto(l.codigo), evento: n(l.evento), descricao: texto(l.descricao), tipo: l.tipo }));
}

/**
 * Vencimento e desconto que recebem os totais do Questor: o ligado ao sistema ou, como no desktop, o primeiro sem
 * referência no cadastro.
 */
async function genericosDe(referencias, t) {
	const semReferencia = await b.consultar(`SELECT CODIGO evento, IFNULL(DESCRICAO, '') descricao, IF(VENC_DESC = 'D', 'D', 'V') tipo
		FROM ${b.FIN()}.cad_venc_desc WHERE TRIM(IFNULL(REFERENCIA, '')) = '' ORDER BY CODIGO`, {}, t);
	const achar = (tipo) => {
		const r = referencias.find((x) => x.tipo === tipo) || semReferencia.find((x) => x.tipo === tipo);
		return r ? { evento: n(r.evento), descricao: texto(r.descricao), tipo } : null;
	};
	return { V: achar('V'), D: achar('D') };
}

async function existentesDe(competencia, codigos, t, travar) {
	if (!codigos.length) return [];
	const linhas = await b.consultar(`SELECT CODIGO codigo, LIG_ID_FUNC funcionario, LIG_ID_PAGAR titulo, IFNULL(OBSERVACAO, '') observacao
		FROM ${b.FIN()}.holerites WHERE COMPETENCIA = :competencia AND LIG_ID_FUNC IN (:codigos) ORDER BY CODIGO${travar ? ' FOR UPDATE' : ''}`, { competencia, codigos }, t);
	return linhas.map((l) => ({ codigo: n(l.codigo), funcionario: n(l.funcionario), titulo: n(l.titulo), observacao: texto(l.observacao) }));
}

/** Competência que vale: a do arquivo (Pholha e Questor) ou a escolhida (Domínio). */
function competenciaDoArquivo(pedido, lido, layout) {
	if (!lido.competencias.length) return { competencia: pedido.competencia, avisos: [] };
	if (lido.competencias.length > 1) {
		throw new ErroHolerite(422, `O arquivo tem mais de uma competência (${lido.competencias.slice(0, 6).join(', ')}). Gere um arquivo para cada uma.`);
	}
	const competencia = lerCompetencia(lido.competencias[0]);
	return { competencia, avisos: competencia === pedido.competencia ? [] : [`O arquivo do ${NOMES[layout]} é da competência ${competencia}, e não de ${pedido.competencia}. Os holerites entram em ${competencia}.`] };
}

async function montar(pedido, t = null) {
	await consulta.estrutura(t);
	const sistema = (await sistemasComLayout(t)).find((s) => s.codigo === pedido.sistema);
	if (!sistema) throw new ErroHolerite(422, 'O sistema de folha escolhido não existe ou não tem layout de importação (Domínio, Pholha ou Questor).');
	let lido;
	try {
		lido = leitores.ler(sistema.layout, pedido.conteudo, { mes: pedido.decimo ? 13 : Number(pedido.competencia.slice(0, 2)) });
	} catch (e) {
		if (e instanceof leitores.ErroArquivo) throw new ErroHolerite(422, e.message);
		throw e;
	}
	const { competencia, avisos } = competenciaDoArquivo(pedido, lido, sistema.layout);
	// O 13º fica em dezembro, como no desktop
	const final = pedido.decimo ? `12/${competencia.slice(3)}` : competencia;
	if (pedido.decimo && final !== competencia) avisos.push(`O 13º salário entra na competência ${final}.`);

	const [lista, referencias] = await Promise.all([colaboradores(t), referenciasDe(sistema.codigo, t)]);
	const genericos = sistema.layout === 'questor' ? await genericosDe(referencias, t) : null;
	if (genericos && genericos.V && genericos.D) avisos.push(`O Questor traz só os totais: eles entram em "${genericos.V.descricao}" e "${genericos.D.descricao}".`);
	const pendentes = regras.ligarEventos(lido.pessoas, referencias, genericos);
	const indice = regras.indexar(lista);
	const codigos = [...new Set(lido.pessoas.map((p) => (regras.localizar(p, sistema.layout, indice, pedido.funcionarios[p.n]).colaborador || {}).codigo).filter(Boolean))].sort((a, z) => a - z);
	const existentes = await existentesDe(final, codigos, t, !!t);
	const r = regras.decidir({ pessoas: lido.pessoas, layout: sistema.layout, indice, existentes, pedido, pendentes });
	const inativos = r.entram.filter((p) => !p.colaborador.ativo);
	if (inativos.length) avisos.push(`${inativos.length === 1 ? '1 colaborador está inativo' : `${inativos.length} colaboradores estão inativos`} no cadastro e o holerite entra assim mesmo: ${inativos.slice(0, 5).map((p) => p.colaborador.nome).join(', ')}${inativos.length > 5 ? '…' : ''}.`);
	return { ...r, sistema, competencia: final, decimo: pedido.decimo, avisos: [...lido.avisos, ...avisos], pessoas: lido.pessoas, conferencia: regras.conferencia(final, pedido.decimo, r.entram) };
}

/** Prévia: { sistema, competencia, decimo, avisos, codigos, bloqueado, resumo, pessoas, conferencia }. */
async function analisar(pedido) {
	const { entram, ...r } = await montar(pedido);
	return { ...r, arquivo: pedido.nome };
}

/** Importa. Devolve { competencia, observacao, incluidos, excluidos } com os holerites lidos do banco, para o log. */
async function importar(pedido, conferencia) {
	if (!conferencia) throw new ErroHolerite(422, 'Faça a prévia antes de importar.');
	const est = await consulta.estrutura();
	return b.emTransacao(null, async (t) => {
		const r = await montar(pedido, t);
		if (r.conferencia !== conferencia) {
			throw new ErroHolerite(409, 'Nada foi importado: os holerites, os colaboradores ou os vencimentos/descontos mudaram desde a prévia. Refaça a prévia e confira antes de importar.', { refazer_previa: true });
		}
		if (r.bloqueado) throw new ErroHolerite(422, 'Nada foi importado: há códigos da folha sem ligação com os vencimentos/descontos do MaestriaTech.');
		if (!r.entram.length) throw new ErroHolerite(422, 'Nenhum funcionário marcado para importar.');

		const { data, hora } = b.agora();
		const observacao = regras.observacao({ nome: pedido.nome, sistema: r.sistema.descricao, competencia: r.competencia, decimo: r.decimo, data: b.dataBr(data), hora });
		const antigos = r.entram.flatMap((p) => p.substitui);
		const excluidos = [];
		for (const codigo of antigos) excluidos.push(await consulta.lerOuFalhar(codigo, t));
		if (antigos.length) {
			await b.executar(`DELETE FROM ${b.FIN()}.itens_holerite WHERE LIG_ID_HOLERITE IN (:antigos)`, { antigos }, t);
			const apagados = await b.executar(`DELETE FROM ${b.FIN()}.holerites WHERE CODIGO IN (:antigos) AND LIG_ID_PAGAR <= 0`, { antigos }, t);
			if (apagados !== antigos.length) throw new ErroHolerite(409, 'Nada foi importado: um holerite mudou durante a gravação. Refaça a prévia.', { refazer_previa: true });
		}
		const incluidos = [];
		for (const p of r.entram) {
			const numero = await b.inserir(`INSERT INTO ${b.FIN()}.holerites (LIG_ID_FUNC, DATA_CADASTRO, COMPETENCIA, SAL_BASE, INSS, FGTS, FGTS_MES, BASE_IRRF,
				VALOR_IRRF, FAIXA_IRRF, TOTAL_VENC, TOTAL_DESC, LIG_ID_PAGAR, OBSERVACAO${est.somar ? ', SOMAR_SAL_BASE' : ''})
				VALUES (:funcionario, :data, :competencia, :salario, 0, 0, 0, :base, 0, 0, :vencimentos, :descontos, 0, :observacao${est.somar ? ", 'N'" : ''})`,
			{ funcionario: p.colaborador.codigo, data, competencia: r.competencia, salario: p.salario, base: p.base_irrf, vencimentos: p.vencimentos, descontos: p.descontos, observacao }, t);
			const valores = p.itens.map((i, k) => `(${n(numero)}, ${k + 1}, ${n(i.evento)}, ${n(i.vencimento)}, ${n(i.desconto)})`);
			await b.executar(`INSERT INTO ${b.FIN()}.itens_holerite (LIG_ID_HOLERITE, ITEM, COD_VENC_DESC, VENCIMENTO, DESCONTO) VALUES ${valores.join(', ')}`, {}, t);
			incluidos.push({
				numero: n(numero), funcionario: p.colaborador.codigo, funcionario_nome: p.colaborador.nome, competencia: r.competencia, salario_base: p.salario, inss: 0, fgts: 0, fgts_mes: 0,
				base_irrf: p.base_irrf, valor_irrf: 0, faixa_irrf: 0, somar_salario_base: 'N', total_vencimentos: p.vencimentos, total_descontos: p.descontos, observacao, titulo: 0,
				itens: p.itens.map((i) => ({ evento: i.evento, descricao: i.evento_nome, vencimento: i.vencimento, desconto: i.desconto })),
			});
		}
		return { competencia: r.competencia, observacao, incluidos, excluidos };
	});
}

module.exports = { regras, opcoes, analisar, importar };
