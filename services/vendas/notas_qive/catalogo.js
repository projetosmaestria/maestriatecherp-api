/*
 * Colunas da grid das Notas Fiscais Qive: as do desktop (emissão, número, emitente, destinatário, valor, chave e nota
 * fiscal SAX) mais o fornecedor no SAX, a natureza da operação e a quantidade de itens. "ordem" = ORDENACOES de regras.js.
 */
function colunas() {
	return {
		emissao: { rotulo: 'Emissão', grupo: 'Nota', tipo: 'data', padrao: true, dado: 'emissao', ordem: 'emissao' },
		numero: { rotulo: 'Número', grupo: 'Nota', tipo: 'numero', padrao: true, dado: 'numero', ordem: 'numero' },
		emitente: { rotulo: 'Emitente', grupo: 'Partes', tipo: 'regra', padrao: true, fixa: true, dado: 'emitente', ordem: 'emitente' },
		destinatario: { rotulo: 'Destinatário', grupo: 'Partes', tipo: 'pessoa', padrao: true, dado: 'destinatario', ordem: 'destinatario' },
		valor: { rotulo: 'Valor (R$)', grupo: 'Nota', tipo: 'moeda', padrao: true, dado: 'valor', ordem: 'valor' },
		nota_sax: { rotulo: 'Nota fiscal MaestriaTech', grupo: 'SAX', tipo: 'nota_sax', padrao: true, dado: 'nota_sax', ordem: 'nota_sax' },
		fornecedor: { rotulo: 'Fornecedor no MaestriaTech', grupo: 'SAX', tipo: 'texto', dado: 'texto_fornecedor' },
		chave: { rotulo: 'Chave de acesso', grupo: 'Nota', tipo: 'texto', dado: 'chave', ordem: 'chave' },
		natureza: { rotulo: 'Natureza da operação', grupo: 'Nota', tipo: 'texto', dado: 'natureza' },
		itens: { rotulo: 'Itens', grupo: 'Nota', tipo: 'numero', dado: 'itens' },
	};
}

module.exports = { colunas };
