const t = require('./tabelas');

/* Resumo do CT-e para o log de alteração, com os textos da tela, a partir de consulta.paraEdicao. */

const ROTULOS = {
	tipo: 'Tipo do CT-e', servico: 'Tipo de serviço', referencia: 'CT-e de origem', observacao_substituicao: 'Observação da substituição',
	empresa: 'Empresa', transacao: 'Transação', serie: 'Série', numero: 'Número', emissao: 'Data de emissão', saida: 'Data de saída', previsao: 'Previsão de entrega', vendedor: 'Vendedor',
	cfop: 'CFOP', envio: 'Cidade de envio', inicio: 'Início da prestação', fim: 'Término da prestação', remetente: 'Remetente', destinatario: 'Destinatário', expedidor: 'Expedidor',
	recebedor: 'Recebedor', tomador: 'Tomador', contribuinte: 'Tomador contribuinte', frete: 'Modalidade do frete', retira: 'Recebedor retira na filial', servicos: 'Serviços', total: 'Total do frete',
	documentos: 'Documentos', valor_carga: 'Valor da carga', produto: 'Produto predominante', outras: 'Outras características', carga: 'Quantidades da carga', rntrc: 'RNTRC', motorista: 'Motorista',
	veiculo: 'Veículo', observacoes: 'Observações', calcular: 'Impostos pelas regras', icms: 'ICMS', pis_cofins: 'PIS/COFINS', ibscbs: 'IBS/CBS', parcelas: 'Parcelas',
};

const rs = (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const parte = (p) => (p ? `${p.codigo} - ${p.nome}` : '');
const dataBr = (v) => String(v || '').slice(0, 10).split('-').reverse().join('/');
const local = (l) => (l.municipio ? `${l.municipio_nome || l.municipio} - ${l.uf}` : '');

function resumo(c, { empresa = '' } = {}) {
	const i = c.impostos;
	return {
		tipo: t.TIPOS_CTE[c.tipo] || c.tipo, servico: t.TIPOS_SERVICO[c.servico] || c.servico, referencia: c.referencia ? `${c.referencia.numero} (${c.referencia.chave})` : '',
		observacao_substituicao: c.observacao_substituicao,
		empresa: empresa || String(c.filial), transacao: `${c.transacao}${c.transacao_nome ? ` - ${c.transacao_nome}` : ''}`, serie: c.serie_texto, numero: String(c.numero),
		emissao: dataBr(c.data_emissao), saida: dataBr(c.data_saida), previsao: dataBr(c.data_previsao), vendedor: c.vendedor ? `${c.vendedor} - ${c.vendedor_nome}` : '', cfop: c.cfop,
		envio: local(c.envio), inicio: local(c.inicio), fim: local(c.fim), remetente: parte(c.remetente), destinatario: parte(c.destinatario), expedidor: parte(c.expedidor), recebedor: parte(c.recebedor),
		tomador: `${t.TOMADORES[c.tomador.papel] || ''}${c.tomador.nome ? ` (${c.tomador.nome})` : ''}`, contribuinte: t.CONTRIBUINTES[c.tomador.contribuinte] || '', frete: t.FRETES[c.modalidade_frete] || '',
		retira: c.retira ? 'Sim' : 'Não', servicos: c.servicos.map((s) => `${s.descricao}: ${rs(s.valor)}`).join('; '), total: rs(c.total),
		documentos: c.documentos.map((d) => d.chave || `${t.DOCUMENTOS[d.tipo] || d.tipo} ${d.numero}`).join(', '), valor_carga: rs(c.carga.valor), produto: c.carga.produto, outras: c.carga.outras,
		carga: c.carga.itens.map((x) => `${x.quantidade} ${x.unidade || x.unidade_original} (${x.tipo_medida})`).join('; '), rntrc: c.rntrc,
		motorista: c.motorista ? `${c.motorista} - ${c.motorista_nome}` : '', veiculo: c.veiculo_placa, observacoes: c.observacoes, calcular: i.calcular ? 'Sim' : 'Não',
		icms: `CST ${t.CSTS[i.icms.cst] || i.icms.cst}, base ${rs(i.icms.base)}, alíquota ${rs(i.icms.aliquota)}%, redução ${rs(i.icms.reducao)}%, valor ${rs(i.icms.valor)}`,
		pis_cofins: `base ${rs(i.pis_cofins.base)}, PIS ${rs(i.pis_cofins.valor_pis)}, COFINS ${rs(i.pis_cofins.valor_cofins)}`,
		ibscbs: i.ibscbs ? `CST ${i.ibscbs.cst}/${i.ibscbs.classificacao}, IBS ${rs(i.ibscbs.ibs_estadual + i.ibscbs.ibs_municipal)}, CBS ${rs(i.ibscbs.cbs)}` : '',
		parcelas: c.parcelas.map((p) => `${p.parcela}: ${rs(p.valor)} em ${dataBr(p.vencimento)} (${p.tipo_nome || p.tipo})`).join('; '),
	};
}

module.exports = { ROTULOS, resumo };
