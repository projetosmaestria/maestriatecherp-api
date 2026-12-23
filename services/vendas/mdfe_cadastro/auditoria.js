const t = require('./tabelas');
const { descrever } = require('./pagamento_frete');

/*
 * Resumo do MDF-e para o log de alteração (utils/auditoria.js): um campo por informação da tela, com os textos que o
 * usuário vê, montado a partir de consulta.paraEdicao (o mesmo formato antes e depois de gravar).
 */

const ROTULOS = {
	empresa: 'Empresa', transacao: 'Transação', serie: 'Série', numero: 'Número', emissao: 'Data de emissão', vendedor: 'Vendedor',
	emitente: 'Tipo de emitente', transportador: 'Tipo de transportador', modal: 'Tipo de transporte', unidade_carga: 'Unidade de carga',
	rntrc: 'RNTRC', codigo_porto: 'Código de agendamento no porto', carregamento: 'Carregamento', descarregamento: 'Descarregamento',
	carga_fracionada: 'Carga fracionada', cidades_descarga: 'Cidades de descarregamento', percurso: 'Percurso',
	veiculo: 'Veículo', veiculo_renavam: 'RENAVAM do veículo', veiculo_tara: 'Tara do veículo', veiculo_peso: 'Peso do veículo',
	veiculo_carroceria: 'Carroceria', veiculo_rodado: 'Rodado', eixos: 'Eixos', lacre: 'Lacre', veiculo_proprietario: 'Proprietário do veículo',
	reboque: 'Reboque', reboque_proprietario: 'Proprietário do reboque', pedagio: 'Vale-pedágio', seguro_responsavel: 'Responsável pelo seguro',
	seguros: 'Seguros', condutores: 'Condutores', ciots: 'CIOT', documentos: 'Documentos', valor_carga: 'Valor da carga', peso_carga: 'Peso bruto da carga',
	unidade_peso: 'Unidade do peso', tipo_carga: 'Tipo de carga', produto: 'Produto predominante', ncm: 'NCM', contratante: 'Contratante',
	pagamentos: 'Pagamento do frete',
	observacoes: 'Observações', dados_adicionais: 'Dados adicionais',
};

const nome = (mapa, valor) => (t.nomesDe(mapa)[valor] || valor || '');
const juntar = (lista) => lista.filter(Boolean).join('; ');
const proprietario = (p) => (p ? juntar([p.nome, p.cpf_cnpj, p.ie && `IE ${p.ie}`, p.rntrc && `RNTRC ${p.rntrc}`, p.uf, nome(t.PROPRIETARIOS, p.tipo)]) : '');

/** @param {object} m resultado de consulta.paraEdicao  @param {object} [extra] { empresa: texto } */
function resumo(m, extra = {}) {
	const v = m.veiculo;
	const rb = m.reboque;
	return {
		empresa: extra.empresa || String(m.filial), transacao: m.transacao_nome ? `${m.transacao} - ${m.transacao_nome}` : String(m.transacao),
		serie: m.serie_texto, numero: String(m.numero), emissao: m.data_emissao, vendedor: m.vendedor ? `${m.vendedor} - ${m.vendedor_nome}` : '',
		emitente: nome(t.EMITENTES, m.emitente), transportador: nome(t.TRANSPORTADORES, m.transportador), modal: nome(t.MODAIS, m.modal),
		unidade_carga: nome(t.UNIDADES_CARGA, m.unidade_carga), rntrc: m.rntrc, codigo_porto: m.codigo_porto,
		carregamento: juntar([m.carregamento.uf, m.carregamento.municipio_nome, m.carregamento.cep]),
		descarregamento: juntar([m.descarregamento.uf, m.descarregamento.municipio_nome, m.descarregamento.cep]),
		carga_fracionada: m.carga_fracionada ? 'Sim' : 'Não', cidades_descarga: m.municipios_descarga.map((x) => x.nome).join(', '),
		percurso: m.trajeto.join(' › '),
		veiculo: juntar([v.placa, v.uf]), veiculo_renavam: v.renavam, veiculo_tara: String(v.tara), veiculo_peso: String(v.peso),
		veiculo_carroceria: nome(t.CARROCERIAS, v.carroceria), veiculo_rodado: nome(t.RODADOS, v.rodado), eixos: nome(t.EIXOS, v.eixos), lacre: v.lacre,
		veiculo_proprietario: v.proprio ? 'Do emitente' : proprietario(v.proprietario),
		reboque: rb ? juntar([rb.placa, rb.uf, `RENAVAM ${rb.renavam}`, `tara ${rb.tara}`, `capacidade ${rb.capacidade}`, nome(t.CARROCERIAS, rb.carroceria)]) : 'Sem reboque',
		reboque_proprietario: rb ? (rb.proprio ? 'Do emitente' : proprietario(rb.proprietario)) : '',
		pedagio: m.pedagio.fornecedor ? juntar([m.pedagio.fornecedor, m.pedagio.responsavel, m.pedagio.comprovante, String(m.pedagio.valor)]) : '',
		seguro_responsavel: nome(t.RESPONSAVEIS_SEGURO, m.seguro_responsavel),
		seguros: m.seguros.map((s) => `${s.nome || s.seguradora} apólice ${s.apolice} averbação ${s.averbacao}`).join('; '),
		condutores: m.condutores.map((x) => `${x.nome} (${x.cpf})`).join('; '), ciots: m.ciots.map((x) => `${x.numero} ${x.responsavel}`).join('; '),
		documentos: m.documentos.map((x) => x.chave).join(', '),
		valor_carga: String(m.carga.valor), peso_carga: String(m.carga.peso), unidade_peso: nome(t.UNIDADES_PESO, m.carga.unidade),
		tipo_carga: nome(t.TIPOS_CARGA, m.carga.tipo), produto: m.carga.produto, ncm: m.carga.ncm,
		contratante: juntar([m.contratante.nome, m.contratante.documento]), pagamentos: (m.pagamentos || []).map((p, i, l) => `${l.length > 1 ? `${i + 1}) ` : ''}${descrever(p)}`).join(' | '), observacoes: m.observacoes, dados_adicionais: juntar(m.dados_adicionais),
	};
}

module.exports = { ROTULOS, resumo };
