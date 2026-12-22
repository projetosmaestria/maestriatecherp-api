/*
 * CT-e em lote (SAX desktop: VENDAS/uFrmTransmissaoLoteCTe.pas, permissão 471): a conferência dos CT-e marcados antes de
 * transmitir, consultar na SEFAZ ou recuperar o XML, e a relação de divergências. Nada é enviado aqui: a tela chama a rota
 * individual de cada CT-e, uma por vez, com o que a conferência liberou.
 *
 * Diferenças do desktop: ele agia em todos os filtrados e tentava transmitir também os já autorizados; aqui são os marcados,
 * e o que não pode entrar na operação aparece com o motivo antes de começar.
 */
const { ErroBaixa } = require('../../financeiro/baixa/banco');
const consulta = require('./consulta');
const sysnf = require('../../fiscal/sysnf');

const LIMITE_LOTE = 100;
const POR_VEZ = 5;
const OPERACOES = { transmitir: 'transmitir', consultar: 'consultar na SEFAZ', recuperar_xml: 'recuperar o XML' };

/** Códigos marcados ("1,2,3" ou lista), sem repetição. 422 sem nenhum, com código inválido ou acima do limite. */
function lerIds(valor) {
	const partes = (Array.isArray(valor) ? valor : String(valor ?? '').split(',')).map((v) => String(v).trim()).filter(Boolean);
	if (partes.some((v) => !/^\d{1,10}$/.test(v) || Number(v) < 1)) throw new ErroBaixa(422, 'Há um código de CT-e inválido na seleção.');
	const ids = [...new Set(partes.map(Number))];
	if (!ids.length) throw new ErroBaixa(422, 'Marque na lista ao menos um CT-e.');
	if (ids.length > LIMITE_LOTE) throw new ErroBaixa(422, `São no máximo ${LIMITE_LOTE} CT-e por vez (foram marcados ${ids.length}).`);
	return ids;
}

/** Mensagem dos erros esperados (com status); falha de banco ou de programa segue para o tratamento da tela. */
const esperado = (e) => { if (!e || !Number(e.status) || Number(e.status) >= 500) throw e; return e.message; };

const CONFERIR = {
	async transmitir(c) {
		const p = await sysnf.cte.previa(c.id);
		return { pendencias: p.pendencias, ambiente: p.ambiente };
	},
	async consultar(c) {
		if (!/[1-9]/.test(c.chave)) return { pendencias: ['O CT-e não tem a chave de acesso: ainda não foi transmitido.'] };
		if (!(await sysnf.cte.usaSysnf(c.empresa))) return { pendencias: ['A empresa deste CT-e não está habilitada para CT-e pelo SysNF (Empresas > Parâmetros da empresa > SysNF).'] };
		return { pendencias: [] };
	},
	async recuperar_xml(c) {
		if (!['A', 'C', 'D'].includes(c.situacao)) return { pendencias: [`O CT-e está ${sysnf.cte.SITUACOES[c.situacao || 'N'] || c.situacao}: só há XML autorizado depois da resposta da SEFAZ.`] };
		if (!/[1-9]/.test(c.chave)) return { pendencias: ['O CT-e não tem a chave de acesso gravada.'] };
		return { pendencias: [] };
	},
};

/** Tomador do CT-e: o cadastro só guarda o código quando é "outros"; nos demais papéis, é o remetente ou o destinatário. */
const tomadorDe = (c) => c.tomador_nome || { 0: c.remetente_nome, 3: c.destinatario_nome }[c.tomador_papel] || '';

async function conferirUm(id, operacao, ctx) {
	let c;
	try { c = await consulta.lerCte(id, ctx); } catch (e) { return { id, numero: 0, serie: '', pronto: false, pendencias: [esperado(e)] }; }
	const item = {
		id: c.id, numero: c.numero, serie: c.serie || '', empresa: c.empresa, emitente: c.emitente_nome || c.empresa_nome || '', tomador: tomadorDe(c),
		situacao: c.situacao, situacao_nome: c.situacao_nome,
	};
	try {
		const r = await CONFERIR[operacao](c);
		return { ...item, ambiente: r.ambiente || null, pronto: !r.pendencias.length, pendencias: r.pendencias };
	} catch (e) { return { ...item, ambiente: null, pronto: false, pendencias: [esperado(e)] }; }
}

/** Confere os CT-e marcados para a operação. Devolve { operacao, itens, prontos, com_pendencia, producao }, na ordem de empresa, série e número. */
async function conferir(ids, operacao, ctx) {
	if (!Object.prototype.hasOwnProperty.call(OPERACOES, operacao)) throw new ErroBaixa(422, 'Operação em lote inválida.');
	const itens = [];
	for (let i = 0; i < ids.length; i += POR_VEZ) itens.push(...await Promise.all(ids.slice(i, i + POR_VEZ).map((id) => conferirUm(id, operacao, ctx))));
	itens.sort((a, b) => (a.empresa || 0) - (b.empresa || 0) || String(a.serie).localeCompare(String(b.serie), 'pt-BR', { numeric: true }) || a.numero - b.numero || a.id - b.id);
	const prontos = itens.filter((x) => x.pronto);
	return { operacao, itens, prontos: prontos.length, com_pendencia: itens.length - prontos.length, producao: prontos.filter((x) => x.ambiente === 'producao').length };
}

/**
 * Relação de divergências (471.03): o que impede transmitir cada CT-e marcado. Os já autorizados, denegados e cancelados
 * não têm o que acertar e só entram na contagem.
 */
async function divergencias(ids, ctx) {
	const { itens } = await conferir(ids, 'transmitir', ctx);
	const abertos = itens.filter((x) => !['A', 'C', 'D'].includes(x.situacao));
	return { conferidos: itens.length, ja_transmitidos: itens.length - abertos.length, itens: abertos.filter((x) => !x.pronto) };
}

module.exports = { LIMITE_LOTE, OPERACOES, lerIds, conferir, divergencias };
