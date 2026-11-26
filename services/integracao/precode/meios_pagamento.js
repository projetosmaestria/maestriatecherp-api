const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const regras = require('./regras');
const { MEIOS_PAGAMENTO } = require('./tabelas');
const empresas = require('./empresas');

/*
 * Meios de Pagamento/Recebimento Precode (uFrmMeioPagamentoPrecode do desktop): os meios de pagamento da Precode (lista
 * fixa) e o tipo de recebimento do SAX de cada um, por empresa (principal.meio_pagamento_precode). Não chama a API.
 *
 * Diferenças do desktop: gravação numa transação (o desktop gravava linha a linha) e o tipo de recebimento precisa ser
 * da empresa (o desktop aceitava o de qualquer empresa).
 */

async function vinculos(filial, tr = null) {
	return b.consultar(`SELECT m.ID id, m.MEIO_PRECODE_ID meio, m.TIPO_RECEBIMENTO_ID tipo, t.NOME tipo_nome
		FROM ${b.PRI()}.meio_pagamento_precode m LEFT JOIN ${b.FIN()}.tip_rece t ON t.CODIGO = m.TIPO_RECEBIMENTO_ID AND t.FILIAL = m.EMPRESA_ID
		WHERE m.EMPRESA_ID = :e ORDER BY m.MEIO_PRECODE_ID`, { e: filial }, tr);
}

async function listar(filial, ctx) {
	const empresa = await empresas.empresa(filial, ctx);
	const ligados = await vinculos(empresa.filial);
	const linhas = Object.entries(MEIOS_PAGAMENTO).map(([meio, nome]) => {
		const v = ligados.find((x) => String(x.meio) === meio);
		return { meio, nome, tipo: v ? Number(v.tipo) : 0, tipo_nome: v ? regras.texto(v.tipo_nome) || `Tipo ${v.tipo}` : '' };
	});
	return { empresa: empresas.paraTela(empresa), linhas };
}

/** Tipos de recebimento da empresa, para a escolha. */
function tiposRecebimento(filial) {
	return b.consultar(`SELECT CODIGO codigo, NOME nome FROM ${b.FIN()}.tip_rece WHERE FILIAL = :e AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY NOME`, { e: Number(filial) || 0 });
}

/** Grava os vínculos ([{ meio, tipo }]; tipo 0 = sem vínculo). */
async function gravar(filial, lista, ctx, { transaction = null } = {}) {
	const pedidos = (Array.isArray(lista) ? lista : []).map((v) => ({ meio: regras.texto(v && v.meio), tipo: Number(v && v.tipo) || 0 }))
		.filter((v) => v.meio);
	const invalidos = pedidos.filter((v) => !MEIOS_PAGAMENTO[v.meio]);
	if (invalidos.length) throw new ErroBaixa(422, `Meio de pagamento da Precode inválido: ${invalidos.map((v) => v.meio).join(', ')}.`);
	return b.emTransacao(transaction, async (tr) => {
		const empresa = await empresas.empresa(filial, ctx, tr);
		const tipos = [...new Set(pedidos.filter((v) => v.tipo).map((v) => v.tipo))];
		if (tipos.length) {
			const achados = await b.consultar(`SELECT CODIGO c FROM ${b.FIN()}.tip_rece WHERE FILIAL = :e AND CODIGO IN (:l)`, { e: empresa.filial, l: tipos }, tr);
			const faltam = tipos.filter((c) => !achados.some((a) => Number(a.c) === c));
			if (faltam.length) throw new ErroBaixa(422, `Tipo(s) de recebimento que não são da empresa ${empresa.filial}: ${faltam.join(', ')}.`);
		}
		const antes = await vinculos(empresa.filial, tr);
		if (pedidos.length) {
			await b.executar(`DELETE FROM ${b.PRI()}.meio_pagamento_precode WHERE EMPRESA_ID = :e AND MEIO_PRECODE_ID IN (:m)`, { e: empresa.filial, m: pedidos.map((v) => v.meio) }, tr);
		}
		for (const v of pedidos.filter((x) => x.tipo)) {
			await b.inserir(`INSERT INTO ${b.PRI()}.meio_pagamento_precode (MEIO_PRECODE_ID, EMPRESA_ID, TIPO_RECEBIMENTO_ID) VALUES (:m, :e, :t)`,
				{ m: v.meio, e: empresa.filial, t: v.tipo }, tr);
		}
		return { empresa: empresa.filial, antes, depois: await vinculos(empresa.filial, tr) };
	});
}

module.exports = { listar, gravar, tiposRecebimento, vinculos };
