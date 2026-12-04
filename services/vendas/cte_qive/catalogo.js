/*
 * Colunas da grid dos Conhecimentos de Transporte Qive: as do desktop (número, emissão, emitente, remetente,
 * destinatário, valor, chave e faturamento no SAX) mais o tomador, a série, o CFOP, o percurso, o modal, a carga e o
 * ICMS. "ordem" = ORDENACOES de regras.js.
 */
function colunas() {
	return {
		emissao: { rotulo: 'Emissão', grupo: 'Conhecimento', tipo: 'data', padrao: true, dado: 'emissao', ordem: 'emissao' },
		numero: { rotulo: 'Número', grupo: 'Conhecimento', tipo: 'numero', padrao: true, dado: 'numero', ordem: 'numero' },
		emitente: { rotulo: 'Emitente (transportadora)', grupo: 'Partes', tipo: 'regra', padrao: true, fixa: true, dado: 'emitente', ordem: 'emitente' },
		remetente: { rotulo: 'Remetente', grupo: 'Partes', tipo: 'pessoa', padrao: true, dado: 'remetente', ordem: 'remetente' },
		destinatario: { rotulo: 'Destinatário', grupo: 'Partes', tipo: 'pessoa', padrao: true, dado: 'destinatario', ordem: 'destinatario' },
		valor: { rotulo: 'Valor (R$)', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor', ordem: 'valor' },
		nota_sax: { rotulo: 'Faturamento MaestriaTech', grupo: 'SAX', tipo: 'nota_sax', padrao: true, dado: 'nota_sax', ordem: 'nota_sax' },
		tomador: { rotulo: 'Tomador', grupo: 'Partes', tipo: 'pessoa', dado: 'tomador', ordem: 'tomador' },
		percurso: { rotulo: 'Origem → destino', grupo: 'Transporte', tipo: 'texto', dado: 'percurso' },
		chave: { rotulo: 'Chave de acesso', grupo: 'Conhecimento', tipo: 'texto', dado: 'chave', ordem: 'chave' },
		cfop: { rotulo: 'CFOP', grupo: 'Conhecimento', tipo: 'texto', dado: 'cfop' },
		natureza: { rotulo: 'Natureza da operação', grupo: 'Conhecimento', tipo: 'texto', dado: 'natureza' },
		modal: { rotulo: 'Modal', grupo: 'Transporte', tipo: 'texto', dado: 'modal' },
		produto_predominante: { rotulo: 'Produto predominante', grupo: 'Transporte', tipo: 'texto', dado: 'produto_predominante' },
		valor_carga: { rotulo: 'Valor da carga (R$)', grupo: 'Valores', tipo: 'moeda', dado: 'valor_carga' },
		valor_icms: { rotulo: 'ICMS (R$)', grupo: 'Valores', tipo: 'moeda', dado: 'valor_icms' },
	};
}

module.exports = { colunas };
