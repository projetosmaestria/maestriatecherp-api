/*
 * Colunas da grid do Controle de Sucata: as do desktop (empresa, datas de faturamento e lançamento, vencimento,
 * faturamento, tipo, vendedor, cliente, débito/crédito, quantidade, valor, saldo, aceite, usuário e data/hora) mais a
 * descrição e a cotação. Só a data ordena (o saldo é corrido).
 */
function colunas() {
	return {
		vencimento: { rotulo: 'Data', grupo: 'Lançamento', tipo: 'data', padrao: true, fixa: true, dado: 'vencimento', ordem: 'data' },
		tipo_documento: { rotulo: 'Documento', grupo: 'Lançamento', tipo: 'documento', padrao: true, dado: 'tipo_documento_nome' },
		cliente: { rotulo: 'Cliente', grupo: 'Lançamento', tipo: 'texto', padrao: true, dado: 'cliente_texto' },
		descricao: { rotulo: 'Descrição', grupo: 'Lançamento', tipo: 'texto', padrao: true, dado: 'descricao' },
		faturamento: { rotulo: 'Faturamento', grupo: 'Faturamento', tipo: 'texto', padrao: true, dado: 'faturamento' },
		quantidade: { rotulo: 'Quantidade', grupo: 'Valores', tipo: 'quantidade', padrao: true, dado: 'quantidade' },
		valor: { rotulo: 'Valor (R$)', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor' },
		saldo: { rotulo: 'Saldo (qtd.)', grupo: 'Valores', tipo: 'quantidade', padrao: true, dado: 'saldo' },
		aceite: { rotulo: 'Aceite', grupo: 'Situação', tipo: 'situacao', padrao: true, dado: 'aceite' },
		vendedor: { rotulo: 'Vendedor', grupo: 'Lançamento', tipo: 'texto', dado: 'vendedor_nome' },
		data_lancamento: { rotulo: 'Data do lançamento', grupo: 'Lançamento', tipo: 'data', dado: 'data_lancamento' },
		data_faturamento: { rotulo: 'Data do faturamento', grupo: 'Faturamento', tipo: 'data', dado: 'data_faturamento' },
		vencimento_original: { rotulo: 'Vencimento original', grupo: 'Lançamento', tipo: 'data', dado: 'vencimento_original' },
		valor_cotacao: { rotulo: 'Cotação (R$)', grupo: 'Valores', tipo: 'moeda', dado: 'valor_cotacao' },
		titulos: { rotulo: 'Financeiro', grupo: 'Situação', tipo: 'titulos', dado: 'titulos' },
		empresa: { rotulo: 'Empresa', grupo: 'Lançamento', tipo: 'texto', dado: 'empresa_nome' },
		pedido: { rotulo: 'Pedido', grupo: 'Faturamento', tipo: 'numero', dado: 'pedido' },
		data_hora: { rotulo: 'Lançado em', grupo: 'Lançamento', tipo: 'texto', dado: 'data_hora' },
		usuario: { rotulo: 'Lançado por', grupo: 'Lançamento', tipo: 'texto', dado: 'usuario_nome' },
		observacao: { rotulo: 'Observação', grupo: 'Lançamento', tipo: 'texto', dado: 'observacao' },
		id: { rotulo: 'Código', grupo: 'Lançamento', tipo: 'numero', dado: 'id' },
	};
}

module.exports = { colunas };
