/*
 * Colunas da grid do Relatório CTE: as do relatório e da planilha do desktop (número, emissão, CFOP, transação,
 * situação, tipo, modal, serviço, início, término, tomador, remetente, destinatário, emitente, valores, nota,
 * motorista e placa) mais a empresa, a origem e a chave.
 */
function colunas() {
	return {
		numero: { rotulo: 'Número', grupo: 'CT-e', tipo: 'cte', padrao: true, fixa: true, dado: 'numero', ordem: 'numero' },
		emissao: { rotulo: 'Emissão', grupo: 'CT-e', tipo: 'data', padrao: true, dado: 'emissao', ordem: 'emissao' },
		empresa: { rotulo: 'Empresa', grupo: 'CT-e', tipo: 'texto', padrao: true, dado: 'empresa_nome', ordem: 'empresa' },
		situacao: { rotulo: 'Situação', grupo: 'CT-e', tipo: 'situacao', padrao: true, dado: 'situacao_nome', ordem: 'situacao' },
		tomador: { rotulo: 'Tomador', grupo: 'Participantes', tipo: 'tomador', padrao: true, dado: 'tomador_nome', ordem: 'tomador' },
		remetente: { rotulo: 'Remetente', grupo: 'Participantes', tipo: 'texto', padrao: true, dado: 'remetente_nome', ordem: 'remetente' },
		destinatario: { rotulo: 'Destinatário', grupo: 'Participantes', tipo: 'texto', padrao: true, dado: 'destinatario_nome', ordem: 'destinatario' },
		trajeto: { rotulo: 'Início → término', grupo: 'Transporte', tipo: 'trajeto', padrao: true, dado: 'municipio_fim_nome' },
		total_prestacao: { rotulo: 'Prestação (R$)', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'total_prestacao', ordem: 'total_prestacao' },
		total_receber: { rotulo: 'A receber (R$)', grupo: 'Valores', tipo: 'moeda', dado: 'total_receber', ordem: 'total_receber' },
		total_carga: { rotulo: 'Carga (R$)', grupo: 'Valores', tipo: 'moeda', dado: 'total_carga', ordem: 'total_carga' },
		cfop: { rotulo: 'CFOP', grupo: 'CT-e', tipo: 'texto', dado: 'cfop', ordem: 'cfop' },
		transacao: { rotulo: 'Transação', grupo: 'CT-e', tipo: 'texto', dado: 'transacao' },
		tipo: { rotulo: 'Tipo', grupo: 'CT-e', tipo: 'texto', dado: 'tipo_nome' },
		modal: { rotulo: 'Modal', grupo: 'Transporte', tipo: 'texto', dado: 'modal_nome' },
		servico: { rotulo: 'Tipo de serviço', grupo: 'Transporte', tipo: 'texto', dado: 'servico_nome' },
		tomador_papel: { rotulo: 'Papel do tomador', grupo: 'Participantes', tipo: 'texto', dado: 'tomador_papel_nome' },
		emitente: { rotulo: 'Emitente', grupo: 'Participantes', tipo: 'texto', dado: 'emitente_nome' },
		nota: { rotulo: 'Nota', grupo: 'CT-e', tipo: 'texto', dado: 'nota' },
		motorista: { rotulo: 'Motorista', grupo: 'Transporte', tipo: 'texto', dado: 'motorista' },
		placa: { rotulo: 'Placa', grupo: 'Transporte', tipo: 'texto', dado: 'placa' },
		origem: { rotulo: 'Origem', grupo: 'CT-e', tipo: 'origem', dado: 'importado' },
		chave: { rotulo: 'Chave', grupo: 'CT-e', tipo: 'texto', dado: 'chave' },
	};
}

module.exports = { colunas };
