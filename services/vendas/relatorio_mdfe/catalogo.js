/*
 * Colunas da grid do Relatório MDF-e: as do relatorioMdfe.fr3 (número, emissão, situação, encerramento, UF de
 * carregamento e descarregamento, placa, condutor, carga, peso, dias e empresa) e as que a tela tem a mais.
 */
function colunas() {
	return {
		numero: { rotulo: 'Número', grupo: 'MDF-e', tipo: 'mdfe', padrao: true, fixa: true, dado: 'numero', ordem: 'numero' },
		emissao: { rotulo: 'Emissão', grupo: 'MDF-e', tipo: 'data_hora', padrao: true, dado: 'emissao', ordem: 'emissao' },
		situacao: { rotulo: 'Situação', grupo: 'MDF-e', tipo: 'situacao', padrao: true, dado: 'situacao_nome', ordem: 'situacao' },
		encerramento: { rotulo: 'Encerramento', grupo: 'MDF-e', tipo: 'encerramento', padrao: true, dado: 'encerramento', ordem: 'encerramento' },
		trajeto: { rotulo: 'UF carreg. → descarreg.', grupo: 'Transporte', tipo: 'trajeto', padrao: true, dado: 'uf_descarregamento' },
		veiculo: { rotulo: 'Veículo', grupo: 'Transporte', tipo: 'veiculo', padrao: true, dado: 'placa', ordem: 'placa' },
		condutor: { rotulo: 'Condutor', grupo: 'Transporte', tipo: 'condutor', padrao: true, dado: 'condutor', ordem: 'condutor' },
		valor_carga: { rotulo: 'Carga (R$)', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor_carga', ordem: 'valor_carga' },
		peso_bruto: { rotulo: 'Peso bruto', grupo: 'Valores', tipo: 'peso', padrao: true, dado: 'peso_bruto', ordem: 'peso_bruto' },
		dias: { rotulo: 'Dias', grupo: 'MDF-e', tipo: 'dias', padrao: true, dado: 'dias' },
		empresa: { rotulo: 'Empresa', grupo: 'MDF-e', tipo: 'texto', dado: 'empresa_nome', ordem: 'empresa' },
		transmissao: { rotulo: 'Transmissão', grupo: 'MDF-e', tipo: 'data', dado: 'transmissao' },
		reboque: { rotulo: 'Reboque', grupo: 'Transporte', tipo: 'texto', dado: 'reboque_placa' },
		ceps: { rotulo: 'CEP carreg. → descarreg.', grupo: 'Transporte', tipo: 'ceps', dado: 'cep_descarregamento' },
		protocolo: { rotulo: 'Protocolo', grupo: 'MDF-e', tipo: 'texto', dado: 'protocolo' },
		chave: { rotulo: 'Chave', grupo: 'MDF-e', tipo: 'texto', dado: 'chave' },
	};
}

module.exports = { colunas };
