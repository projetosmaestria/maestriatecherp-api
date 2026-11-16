const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const filtros = require('../../controllers/imobiliaria/locacao_filtros');
const calculo = require('./locacao_calculo');
const locacoes = require('./locacao');

/*
 * Imobiliária > Contratos de locação > Alterar parcelas (SAX desktop: IMOBILIARIA/forms_cadastro/u_cadastroParcelasLocacao.pas,
 * aberto pelo menu "Parcelas/Descontos" da consulta de locações; regras revisadas no commit 223030af5 do develop).
 * Altera, parcela a parcela, o número, o tipo de recebimento, o valor bruto (com a permissão 449.12), o desconto e o
 * vencimento das parcelas em aberto ou em prévia de um contrato:
 *   - parcela faturada ou cancelada não muda (409); parcela alterada por outra pessoa depois que a tela abriu também não
 *     (409, a tela recarrega) — o desktop recusava a gravação nesse caso;
 *   - vencimento obrigatório e dentro da vigência do contrato; ao mudar, a parcela fica com "vencimento alterado" e o dia
 *     da semana é refeito;
 *   - número da parcela de 1 até a quantidade de parcelas do imóvel (box ou sub-box); números repetidos no mesmo imóvel
 *     (fora as canceladas) só com a confirmação da tela (confirmar_repetidas = 'S'), porque há contratos antigos assim;
 *   - valor bruto zero ou mais (há contratos com parcela de valor zero de propósito) e não menor que o desconto;
 *     desconto de zero até o bruto; valor da parcela = bruto - desconto, em centavos;
 *   - tipo de recebimento trocado precisa existir e estar ativo (o código já gravado pode continuar como está).
 * O recálculo das parcelas no formulário do contrato refaz as parcelas em aberto (e desfaz estas alterações), como no desktop.
 */

const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction) => principal.query(sql, { replacements, transaction });
const arred = (v) => Math.round((Number(v) + Number.EPSILON) * 100) / 100;
const dataIso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '').slice(0, 10)) && !Number.isNaN(Date.parse(String(v).slice(0, 10))) ? String(v).slice(0, 10) : '');
const br = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const fmt = (v) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const tipoImovel = (t) => (String(t || '').toUpperCase() === 'S' ? 'S' : 'B');
const numero = (v) => {
	if (v === null || v === undefined || v === '') return null;
	const n = typeof v === 'number' ? v : Number(String(v).replace(/\./g, '').replace(',', '.'));
	return Number.isFinite(n) ? n : NaN;
};

// Campos alteráveis e como cada um é comparado (o "original" que a tela mandou x o que está gravado)
const CAMPOS = ['parcela', 'tipo_recebimento', 'valor_bruto', 'valor_desconto', 'vencimento'];
const igual = (campo, a, b) => (['valor_bruto', 'valor_desconto'].includes(campo)
	? Math.abs(Number(a || 0) - Number(b || 0)) < 0.005
	: String(campo === 'vencimento' ? dataIso(a) : Number(a || 0)) === String(campo === 'vencimento' ? dataIso(b) : Number(b || 0)));

const rotuloParcela = (p) => `Parcela ${p.parcela}${p.imovel_nome ? ` (${p.imovel_nome})` : ''}`;
/** Texto do log só com o que mudou na parcela (o valor entra quando muda o bruto ou o desconto). */
function comoTexto(p, mudou, nomesTipo) {
	const partes = [];
	if (mudou.parcela) partes.push(`nº ${p.parcela}`);
	if (mudou.vencimento) partes.push(`vencimento ${br(p.vencimento)}`);
	if (mudou.valor_bruto) partes.push(`bruto ${fmt(p.valor_bruto)}`);
	if (mudou.valor_desconto) partes.push(`desconto ${fmt(p.valor_desconto)}`);
	if (mudou.valor_bruto || mudou.valor_desconto) partes.push(`valor ${fmt(p.valor)}`);
	if (mudou.tipo_recebimento) partes.push(`tipo de recebimento ${p.tipo_recebimento ? `${p.tipo_recebimento}${nomesTipo.get(Number(p.tipo_recebimento)) ? ` - ${nomesTipo.get(Number(p.tipo_recebimento))}` : ''}` : '(nenhum)'}`);
	return partes.join(' · ');
}

/** Números repetidos no mesmo imóvel (fora as canceladas): ['Parcela 3 do imóvel 12', ...]. */
function repetidas(lista) {
	const vistos = new Set();
	const saida = [];
	for (const p of lista) {
		if (p.situacao === 'C') continue;
		const chave = `${tipoImovel(p.tipo_imovel)}|${p.imovel}|${p.parcela}`;
		if (vistos.has(chave)) saida.push(`Parcela ${p.parcela} do imóvel ${p.imovel_nome || p.imovel}`);
		else vistos.add(chave);
	}
	return [...new Set(saida)];
}

/**
 * Grava as alterações. corpo: { parcelas: [{ controle, parcela, tipo_recebimento, valor_bruto, valor_desconto, vencimento,
 * original: { mesmos campos, como a tela carregou } }], confirmar_repetidas: 'S'|'N' }.
 * Devolve { antes, depois, alteradas } (antes/depois: { 'p<controle>': texto } para a auditoria; rotulos: nomes das parcelas).
 */
async function alterar(id, corpo, { liberadas = null, podeAlterarValor = false } = {}) {
	const numeroLocacao = locacoes.codigoReal(id);
	const contrato = await locacoes.ler(numeroLocacao, liberadas); // 404 para contrato inexistente ou de empresa não liberada
	const pedidas = Array.isArray(corpo && corpo.parcelas) ? corpo.parcelas : [];
	if (!pedidas.length) throw new locacoes.ErroLocacao('invalido', 'Nenhuma parcela foi alterada.', { erros: ['Nenhuma parcela foi alterada.'] });

	const atuais = await locacoes.parcelasDe(id, liberadas);
	const porControle = new Map(atuais.map((p) => [p.controle, p]));
	const problemas = [];
	const conflitos = [];
	const semValor = [];
	const novas = new Map();
	const tiposTrocados = new Set();

	for (const pedida of pedidas) {
		const controle = Number(pedida && pedida.controle);
		const atual = porControle.get(controle);
		if (!atual) { problemas.push(`A parcela ${controle || ''} não pertence a este contrato.`.replace('  ', ' ')); continue; }
		const nome = rotuloParcela(atual);
		if (atual.situacao === 'F' || atual.situacao === 'C') {
			conflitos.push(`${nome}: ${atual.situacao === 'F' ? 'já foi faturada' : 'foi cancelada'}.`);
			continue;
		}
		const original = (pedida && pedida.original) || {};
		if (CAMPOS.some((c) => original[c] !== undefined && !igual(c, original[c], atual[c]))) {
			conflitos.push(`${nome}: foi alterada por outra pessoa depois que a tela foi aberta.`);
			continue;
		}

		const nova = { ...atual };
		// Número da parcela: de 1 até a quantidade de parcelas do imóvel (todas as situações, como o desktop)
		if (pedida.parcela !== undefined) {
			const n = Number(pedida.parcela);
			const total = atuais.filter((p) => p.imovel === atual.imovel && p.tipo_imovel === atual.tipo_imovel).length;
			if (!Number.isInteger(n) || n < 1 || n > total) problemas.push(`${nome}: o número deve ser de 1 a ${total} (parcelas deste imóvel).`);
			else nova.parcela = n;
		}
		if (pedida.vencimento !== undefined) {
			const v = dataIso(pedida.vencimento);
			if (!v) problemas.push(`${nome}: informe o vencimento.`);
			else if ((contrato.vigencia_inicial && v < contrato.vigencia_inicial) || (contrato.vigencia_final && v > contrato.vigencia_final)) {
				problemas.push(`${nome}: o vencimento ${br(v)} está fora da vigência do contrato (${br(contrato.vigencia_inicial)} a ${br(contrato.vigencia_final)}).`);
			} else nova.vencimento = v;
		}
		if (pedida.valor_bruto !== undefined) {
			const b = numero(pedida.valor_bruto);
			if (b === null || Number.isNaN(b) || b < 0) problemas.push(`${nome}: o valor bruto não pode ser vazio nem negativo.`);
			else if (!igual('valor_bruto', b, atual.valor_bruto) && !podeAlterarValor) semValor.push(nome);
			else nova.valor_bruto = arred(b);
		}
		if (pedida.valor_desconto !== undefined) {
			const d = numero(pedida.valor_desconto);
			if (Number.isNaN(d) || (d !== null && d < 0)) problemas.push(`${nome}: o desconto não pode ser negativo.`);
			else nova.valor_desconto = arred(d || 0);
		}
		if (nova.valor_desconto > nova.valor_bruto) problemas.push(`${nome}: o desconto (${fmt(nova.valor_desconto)}) não pode ser maior que o valor bruto (${fmt(nova.valor_bruto)}).`);
		nova.valor = arred(nova.valor_bruto - nova.valor_desconto);
		if (pedida.tipo_recebimento !== undefined) {
			const t = Number(pedida.tipo_recebimento) || 0;
			if (t !== atual.tipo_recebimento) {
				if (t <= 0) problemas.push(`${nome}: informe o tipo de recebimento.`);
				else { nova.tipo_recebimento = t; tiposTrocados.add(t); }
			}
		}
		if (nova.vencimento !== atual.vencimento) nova.alterou_vencimento = 'S';
		if (CAMPOS.some((c) => !igual(c, nova[c], atual[c]))) novas.set(controle, nova);
	}

	if (tiposTrocados.size) {
		const validos = new Set((await consultar(`SELECT CODIGO codigo FROM ${filtros.financeiro()}.tip_rece WHERE CODIGO IN (:lista) AND COALESCE(ATIVO, 'S') <> 'N'`,
			{ lista: [...tiposTrocados] })).map((t) => Number(t.codigo)));
		for (const t of tiposTrocados) if (!validos.has(t)) problemas.push(`O tipo de recebimento ${t} não existe ou está inativo.`);
	}
	if (semValor.length) {
		throw new locacoes.ErroLocacao('sem_permissao', `Você não tem permissão para alterar o valor bruto das parcelas (${semValor.join(', ')}).`);
	}
	if (conflitos.length) {
		throw new locacoes.ErroLocacao('em_uso', `Algumas parcelas mudaram depois que a tela foi aberta. Atualize a lista e faça as alterações de novo. ${conflitos.join(' ')}`, { erros: conflitos });
	}
	if (problemas.length) throw new locacoes.ErroLocacao('invalido', problemas.join(' '), { erros: problemas });
	if (!novas.size) throw new locacoes.ErroLocacao('invalido', 'Nenhuma parcela foi alterada.', { erros: ['Nenhuma parcela foi alterada.'] });

	const depoisLista = atuais.map((p) => novas.get(p.controle) || p);
	const repetidos = repetidas(depoisLista);
	if (repetidos.length && String(corpo.confirmar_repetidas || '').toUpperCase() !== 'S') {
		throw new locacoes.ErroLocacao('invalido', `Há números de parcela repetidos no mesmo imóvel: ${repetidos.join(', ')}. Confirme para gravar assim mesmo.`,
			{ erros: repetidos, repetidas: repetidos, confirmar: true });
	}

	await principal.transaction(async (transaction) => {
		for (const p of novas.values()) {
			const original = porControle.get(p.controle);
			// Só grava se a parcela continua como foi lida (em aberto ou prévia, com os mesmos valores)
			const [resultado] = await executar(`UPDATE locacao_parcelas SET PARCELA = :parcela, LIG_TIPO_RECEBIMENTO = :tipo, VALOR_BRUTO = :bruto,
				VALOR_DESCONTO = :desconto, VALOR = :valor, VENCIMENTO = :vencimento, DIA_SEMANA = :dia, ALTEROU_VENCIMENTO = :alterou
				WHERE ID_CONTROLE = :controle AND LIG_ID_LOCACAO = :n AND SITUACAO IN ('A', 'P') AND SITUACAO = :situacao AND PARCELA = :parcelaAntes
				AND LIG_TIPO_RECEBIMENTO = :tipoAntes AND ABS(COALESCE(VALOR_BRUTO, VALOR) - :brutoAntes) < 0.005 AND ABS(VALOR_DESCONTO - :descontoAntes) < 0.005
				AND VENCIMENTO = :vencimentoAntes`, {
				parcela: p.parcela, tipo: p.tipo_recebimento, bruto: p.valor_bruto, desconto: p.valor_desconto, valor: p.valor, vencimento: p.vencimento,
				dia: p.vencimento !== original.vencimento ? calculo.diaSemana(p.vencimento) : original.dia_semana, alterou: p.alterou_vencimento === 'S' ? 'S' : 'N',
				controle: p.controle, n: numeroLocacao, situacao: original.situacao, parcelaAntes: original.parcela, tipoAntes: original.tipo_recebimento,
				brutoAntes: original.valor_bruto, descontoAntes: original.valor_desconto, vencimentoAntes: original.vencimento,
			}, transaction);
			if (!resultado || !resultado.affectedRows) {
				throw new locacoes.ErroLocacao('em_uso', `${rotuloParcela(original)} mudou enquanto era gravada. Atualize a lista e faça as alterações de novo.`);
			}
		}
		await executar('UPDATE locacoes SET DATA_ALTERACAO = :hoje WHERE ID_LOCACAO = :n',
			{ hoje: new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }), n: numeroLocacao }, transaction);
	});

	const codigosTipo = [...new Set([...novas.values()].flatMap((p) => [p.tipo_recebimento, porControle.get(p.controle).tipo_recebimento]).map(Number).filter((c) => c > 0))];
	const nomesTipo = new Map(codigosTipo.length
		? (await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${filtros.financeiro()}.tip_rece WHERE CODIGO IN (:lista)`, { lista: codigosTipo }).catch(() => []))
			.map((t) => [Number(t.codigo), t.nome || ''])
		: []);
	const antes = {};
	const depois = {};
	const rotulos = {};
	for (const p of novas.values()) {
		const original = porControle.get(p.controle);
		const mudou = Object.fromEntries(CAMPOS.map((c) => [c, !igual(c, p[c], original[c])]));
		const chave = `p${p.controle}`;
		rotulos[chave] = rotuloParcela(original);
		antes[chave] = comoTexto(original, mudou, nomesTipo);
		depois[chave] = comoTexto(p, mudou, nomesTipo);
	}
	return { contrato, antes, depois, rotulos, alteradas: novas.size };
}

module.exports = { alterar, repetidas };
