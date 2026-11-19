/*
 * Colunas da grid da Conta Corrente do Vendedor: as do desktop (empresa, data do faturamento, faturamento, tipo de
 * documento, vendedor, débito/crédito, data do lançamento, valor, saldo, cliente/fornecedor da nota, aceite,
 * verificação financeira, data/hora e usuário do lançamento) mais a descrição. Só a data ordena (o saldo é corrido).
 */
function colunas() {
	return {
		data_faturamento: { rotulo: 'Data', grupo: 'Lançamento', tipo: 'data', padrao: true, fixa: true, dado: 'data_faturamento', ordem: 'data' },
		tipo_documento: { rotulo: 'Documento', grupo: 'Lançamento', tipo: 'documento', padrao: true, dado: 'tipo_documento_nome' },
		descricao: { rotulo: 'Descrição', grupo: 'Lançamento', tipo: 'texto', padrao: true, dado: 'descricao' },
		faturamento: { rotulo: 'Faturamento', grupo: 'Faturamento', tipo: 'texto', padrao: true, dado: 'faturamento' },
		cliente_fornecedor: { rotulo: 'Cliente/fornecedor', grupo: 'Faturamento', tipo: 'texto', padrao: true, dado: 'cliente_fornecedor' },
		vendedor: { rotulo: 'Vendedor', grupo: 'Lançamento', tipo: 'vendedor', padrao: true, dado: 'vendedor_nome' },
		valor: { rotulo: 'Valor (R$)', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor' },
		saldo: { rotulo: 'Saldo (R$)', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'saldo' },
		aceite: { rotulo: 'Aceite', grupo: 'Situação', tipo: 'situacao', padrao: true, dado: 'aceite' },
		data_lancamento: { rotulo: 'Data do lançamento', grupo: 'Lançamento', tipo: 'data', dado: 'data_lancamento' },
		empresa: { rotulo: 'Empresa', grupo: 'Lançamento', tipo: 'texto', dado: 'empresa_nome' },
		pedido: { rotulo: 'Pedido', grupo: 'Faturamento', tipo: 'numero', dado: 'pedido' },
		verificacao_financeira: { rotulo: 'Verificação financeira', grupo: 'Situação', tipo: 'sn', dado: 'verificacao_financeira' },
		data_hora: { rotulo: 'Lançado em', grupo: 'Lançamento', tipo: 'texto', dado: 'data_hora' },
		usuario: { rotulo: 'Lançado por', grupo: 'Lançamento', tipo: 'texto', dado: 'usuario_nome' },
		observacao: { rotulo: 'Observação', grupo: 'Lançamento', tipo: 'texto', dado: 'observacao' },
		id: { rotulo: 'Código', grupo: 'Lançamento', tipo: 'numero', dado: 'id' },
	};
}

module.exports = { colunas };
