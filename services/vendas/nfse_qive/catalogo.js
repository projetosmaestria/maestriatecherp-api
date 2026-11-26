/*
 * Colunas da grid das Notas Fiscais de Serviço Qive: as do desktop (número, emissão, emitente/prestador,
 * destinatário/tomador, valor e o id da Qive) mais o intermediário, a competência, o serviço, o município, o código de
 * verificação, a chave da NFS-e nacional, o valor líquido e o ISS. "ordem" = ORDENACOES de regras.js.
 */
function colunas() {
	return {
		emissao: { rotulo: 'Emissão', grupo: 'Nota', tipo: 'data', padrao: true, dado: 'emissao', ordem: 'emissao' },
		numero: { rotulo: 'Número', grupo: 'Nota', tipo: 'texto', padrao: true, dado: 'numero', ordem: 'numero' },
		prestador: { rotulo: 'Prestador', grupo: 'Partes', tipo: 'pessoa', padrao: true, fixa: true, dado: 'prestador', ordem: 'prestador' },
		tomador: { rotulo: 'Tomador', grupo: 'Partes', tipo: 'pessoa', padrao: true, dado: 'tomador', ordem: 'tomador' },
		valor: { rotulo: 'Valor dos serviços (R$)', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor', ordem: 'valor' },
		discriminacao: { rotulo: 'Serviço', grupo: 'Serviço', tipo: 'texto', padrao: true, dado: 'discriminacao' },
		intermediario: { rotulo: 'Intermediário', grupo: 'Partes', tipo: 'pessoa', dado: 'intermediario' },
		competencia: { rotulo: 'Competência', grupo: 'Nota', tipo: 'data', dado: 'competencia', ordem: 'competencia' },
		item_servico: { rotulo: 'Item / código do serviço', grupo: 'Serviço', tipo: 'texto', dado: 'item_servico' },
		municipio: { rotulo: 'Município', grupo: 'Serviço', tipo: 'texto', dado: 'municipio', ordem: 'municipio' },
		valor_liquido: { rotulo: 'Valor líquido (R$)', grupo: 'Valores', tipo: 'moeda', dado: 'valor_liquido' },
		valor_iss: { rotulo: 'ISS (R$)', grupo: 'Valores', tipo: 'moeda', dado: 'valor_iss' },
		iss_retido: { rotulo: 'ISS retido', grupo: 'Valores', tipo: 'sn', dado: 'iss_retido' },
		codigo_verificacao: { rotulo: 'Código de verificação', grupo: 'Nota', tipo: 'texto', dado: 'codigo_verificacao' },
		chave_nfse: { rotulo: 'Chave da NFS-e nacional', grupo: 'Nota', tipo: 'texto', dado: 'chave_nfse' },
		id: { rotulo: 'Id na Qive', grupo: 'Nota', tipo: 'texto', dado: 'id' },
	};
}

module.exports = { colunas };
