/*
 * Retorno das APIs "pagamentos" e "recolhimentos" da Receita (Apuração Assistida da CBS, v1.5) → pagamentos. Função
 * pura. Um pagamento por número de DARF, com a composição (período, vencimento, chave da nota e valores).
 *
 *   { tiqueteSolicitacao, ni, niConsumidor, geradoEm,
 *     apuracao: [ { dataArrecadacao, pagamentos: [ { numeroDARF, tipo (1 RAD | 2 PCONT), niAdquirente, niContribuinte,
 *                   composicao: [ { sequencial, pa, vencimento, niContribuinte, niFornecedor, chaveDFE, principal, multa, juros, total } ] } ] } ] }
 */

const { dataLocal, ErroArquivo } = require('../debito_cbs/arquivos');
const regras = require('./regras');

const numero = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0; };
const data = (v) => { const m = String(v || '').trim().match(/^(\d{4}-\d{2}-\d{2})/); return m ? m[1] : null; };
const ni = (v) => regras.digitos(v).slice(0, 14) || null;

function comoObjeto(conteudo) {
	if (conteudo && typeof conteudo === 'object' && !Buffer.isBuffer(conteudo)) return conteudo;
	try { return JSON.parse(String(conteudo).replace(/^\uFEFF/, '')); } catch (e) { throw new ErroArquivo('O arquivo não é um JSON válido.'); }
}

/**
 * JSON da Receita → { geradoEm, pagamentos }. base: raiz do CNPJ esperada; api: PAGAMENTOS ou RECOLHIMENTOS.
 * pagamento: { numeroDarf, tipo, origem, dataArrecadacao, niAdquirente, niContribuinte, principal, multa, juros, total, itens }.
 * O mesmo número de DARF repetido no arquivo fica com a última posição.
 */
function lerPagamentos(conteudo, base, api) {
	const j = comoObjeto(conteudo);
	if (!Array.isArray(j.apuracao)) throw new ErroArquivo('O arquivo não tem a lista de pagamentos da CBS.');
	if (regras.digitos(j.ni).slice(0, 8) !== base) throw new ErroArquivo('O arquivo é de outro CNPJ.');
	const porNumero = new Map();
	for (const a of j.apuracao) {
		const arrecadacao = data(a.dataArrecadacao);
		if (!arrecadacao) throw new ErroArquivo(`Data de arrecadação inválida no arquivo: ${String(a.dataArrecadacao).slice(0, 20)}.`);
		for (const p of a.pagamentos || []) {
			const numeroDarf = regras.digitos(p.numeroDARF).slice(0, 17);
			if (!numeroDarf) throw new ErroArquivo('Há pagamento sem o número do DARF no arquivo.');
			const origem = regras.origemDe(api, p.tipo);
			// Tipo que a documentação não tem (formato novo da Receita): o pagamento fica de fora e o resto do arquivo segue;
			// o painel da CBS registra o caso e avisa (painel_cbs/formato_novo.js). Tipo conhecido na API errada é erro.
			if (!origem && ![1, 2].includes(Number(p.tipo))) continue;
			if (!origem) throw new ErroArquivo(`Tipo de pagamento inválido no arquivo (DARF ${numeroDarf}): ${String(p.tipo).slice(0, 5)}.`);
			const itens = (p.composicao || []).map((c, i) => {
				const periodo = regras.periodoDe(c.pa);
				if (c.pa && !periodo) throw new ErroArquivo(`Período de apuração inválido no arquivo (DARF ${numeroDarf}): ${String(c.pa).slice(0, 20)}.`);
				const seq = parseInt(c.sequencial, 10);
				const principal = numero(c.principal);
				const multa = numero(c.multa);
				const juros = numero(c.juros);
				return {
					sequencial: Number.isInteger(seq) && seq > 0 ? seq : i + 1, periodo, vencimento: data(c.vencimento), niContribuinte: ni(c.niContribuinte),
					niFornecedor: ni(c.niFornecedor), chave: regras.digitos(c.chaveDFE).slice(0, 100) || null, principal, multa, juros,
					total: c.total === undefined || c.total === null ? numero(principal + multa + juros) : numero(c.total),
				};
			});
			// Sequencial repetido (formato ainda a conferir): a posição na lista
			if (new Set(itens.map((i) => i.sequencial)).size !== itens.length) itens.forEach((i, k) => { i.sequencial = k + 1; });
			const soma = (c) => numero(itens.reduce((s, i) => s + i[c], 0));
			porNumero.set(numeroDarf, {
				numeroDarf, tipo: origem === 'PAGO_PELA_EMPRESA' ? 'CONTRIBUINTE' : 'ADQUIRENTE', origem, dataArrecadacao: arrecadacao,
				niAdquirente: ni(p.niAdquirente), niContribuinte: ni(p.niContribuinte), principal: soma('principal'), multa: soma('multa'), juros: soma('juros'), total: soma('total'), itens,
			});
		}
	}
	return { geradoEm: dataLocal(j.geradoEm), pagamentos: [...porNumero.values()] };
}

module.exports = { lerPagamentos, ErroArquivo };
