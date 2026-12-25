const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const cat = require('./catalogo');
const consulta = require('./consulta');

/*
 * Acompanhamento dos emplacamentos (situação, motivo, sub-região e observações), de um ou de vários de uma vez. Os dados da
 * planilha não são alterados nem excluídos pela tela. Vários: tudo ou nada.
 */

const MAX_LOTE = 1000;

async function conferirSubregiao(codigo, t) {
	if (!codigo) return;
	const [s] = await b.consultar(`SELECT CODIGO FROM ${b.PUB()}.subregioes WHERE CODIGO = :codigo`, { codigo }, t);
	if (!s) throw regras.erro(422, `A sub-região ${codigo} não existe.`);
}

/** Altera o acompanhamento. Devolve [{ antes, depois }] no formato da tela (para o log), só dos que mudaram. */
async function alterar(chassis, dados, usuario) {
	const lista = [...new Set((Array.isArray(chassis) ? chassis : []).map((c) => regras.texto(c).toUpperCase()).filter(Boolean))];
	if (!lista.length) throw regras.erro(422, 'Escolha ao menos um emplacamento.');
	if (lista.length > MAX_LOTE) throw regras.erro(422, `Altere até ${MAX_LOTE.toLocaleString('pt-BR')} emplacamentos por vez.`);
	return b.emTransacao(null, async (t) => {
		const gravados = await consulta.brutos(lista, usuario, t, { travar: true });
		const faltam = lista.filter((c) => !gravados.has(c));
		if (faltam.length) throw regras.erro(404, `Emplacamento não encontrado: ${faltam.slice(0, 5).join(', ')}${faltam.length > 5 ? '…' : ''}.`);
		const alterados = [];
		let conferida = false;
		for (const chassi of lista) {
			const atual = gravados.get(chassi);
			const novo = regras.normalizarAcompanhamento(dados, atual);
			if (!conferida) { await conferirSubregiao(novo.subregiao_id, t); conferida = true; }
			const campos = Object.keys(novo).filter((k) => String(novo[k] ?? '') !== String(atual[k] ?? (k === 'situacao' ? 0 : '')));
			if (!campos.length) continue;
			const antes = await consulta.ler(chassi, usuario, t);
			await b.executar(`UPDATE ${cat.TABELA()} SET ${campos.map((k) => `${k} = :${k}`).join(', ')} WHERE chassi = :chassi`, { ...novo, chassi: atual.chassi }, t);
			// Sem o limite do vendedor: ele pode ter passado o emplacamento para a sub-região de outro
			alterados.push({ antes, depois: await consulta.ler(chassi, { total: true }, t) });
		}
		return alterados;
	});
}

module.exports = { alterar, MAX_LOTE };
