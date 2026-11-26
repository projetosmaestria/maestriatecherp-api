/*
 * Colunas da grid do Acerto de Venda Ambulante: as do desktop (código, vendedor, saldo, data de cadastro, data
 * finalizada) mais a situação, o setor, os totais e a data de faturamento.
 */
function colunas() {
	return {
		codigo: { rotulo: 'Código', grupo: 'Acerto', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		vendedor: { rotulo: 'Vendedor', grupo: 'Acerto', tipo: 'vendedor', padrao: true, fixa: true, dado: 'vendedor_nome', ordem: 'vendedor' },
		setor: { rotulo: 'Setor', grupo: 'Acerto', tipo: 'texto', padrao: true, dado: 'setor_nome' },
		data: { rotulo: 'Data de cadastro', grupo: 'Acerto', tipo: 'data', padrao: true, dado: 'data', ordem: 'data' },
		situacao: { rotulo: 'Situação', grupo: 'Acerto', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },
		saldo_final: { rotulo: 'Saldo final (R$)', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'saldo_final', ordem: 'saldo_final' },
		finalizado_em: { rotulo: 'Finalizado em', grupo: 'Acerto', tipo: 'texto', padrao: true, dado: 'finalizado_em', ordem: 'finalizado_em' },
		total_produtos: { rotulo: 'Total de produtos (R$)', grupo: 'Valores', tipo: 'moeda', dado: 'total_produtos' },
		total_descontos: { rotulo: 'Descontos (R$)', grupo: 'Valores', tipo: 'moeda', dado: 'total_descontos' },
		total_liquido: { rotulo: 'Total líquido (R$)', grupo: 'Valores', tipo: 'moeda', dado: 'total_liquido' },
		faturado_em: { rotulo: 'Faturado em', grupo: 'Acerto', tipo: 'texto', dado: 'faturado_em' },
		observacao: { rotulo: 'Observação', grupo: 'Acerto', tipo: 'texto', dado: 'observacao' },
	};
}

module.exports = { colunas };
