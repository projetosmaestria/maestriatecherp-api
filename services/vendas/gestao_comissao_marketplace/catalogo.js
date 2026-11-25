/*
 * Colunas da grid do Gerenciador de Comissão Marketplace: as da consulta do desktop (cadastro, pedido, código
 * interno, tipo, marketplace, integração, parcela, base, comissão, %, liberação, pagamento, cancelamento, forma de
 * lançamento e identificado na conciliação) e as que a tela tem a mais (empresa, origem e tipo de lançamento).
 */
function colunas() {
	return {
		cadastro: { rotulo: 'Cadastro', grupo: 'Comissão', tipo: 'data_hora', padrao: true, dado: 'cadastro', ordem: 'cadastro' },
		pedido: { rotulo: 'Pedido', grupo: 'Pedido', tipo: 'pedido', padrao: true, fixa: true, dado: 'pedido', ordem: 'pedido' },
		tipo: { rotulo: 'Tipo', grupo: 'Comissão', tipo: 'tipo', padrao: true, dado: 'tipo_nome', ordem: 'tipo' },
		vendedor: { rotulo: 'Vendedor/marketplace', grupo: 'Comissão', tipo: 'vendedor', padrao: true, dado: 'vendedor_nome', ordem: 'vendedor' },
		api: { rotulo: 'Integração', grupo: 'Comissão', tipo: 'texto', padrao: true, dado: 'api_nome', ordem: 'api' },
		base: { rotulo: 'Base (R$)', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'base', ordem: 'base' },
		comissao: { rotulo: 'Comissão (R$)', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'comissao', ordem: 'comissao' },
		percentual: { rotulo: '%', grupo: 'Valores', tipo: 'percentual', padrao: true, dado: 'percentual' },
		origem: { rotulo: 'Origem', grupo: 'Comissão', tipo: 'origem', padrao: true, dado: 'origem_nome' },
		parcela: { rotulo: 'Parcela', grupo: 'Comissão', tipo: 'numero', dado: 'parcela' },
		liberacao: { rotulo: 'Liberação', grupo: 'Datas', tipo: 'data', dado: 'liberacao', ordem: 'liberacao' },
		pagamento: { rotulo: 'Pagamento', grupo: 'Datas', tipo: 'data', dado: 'pagamento', ordem: 'pagamento' },
		cancelamento: { rotulo: 'Cancelamento', grupo: 'Datas', tipo: 'data', dado: 'cancelamento' },
		empresa: { rotulo: 'Empresa', grupo: 'Pedido', tipo: 'texto', dado: 'empresa_nome', ordem: 'empresa' },
		tipo_lancamento: { rotulo: 'Tipo de lançamento', grupo: 'Comissão', tipo: 'texto', dado: 'tipo_lancamento_nome' },
		identificado: { rotulo: 'Identificado na conciliação', grupo: 'Comissão', tipo: 'sn', dado: 'identificado_conciliacao' },
	};
}

module.exports = { colunas };
