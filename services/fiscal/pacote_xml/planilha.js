const XLSX = require('xlsx');
const { SITUACOES, mesBr } = require('./regras');

/* Planilha que acompanha o pacote mensal de XML: resumo, todos os documentos, o que faltou e as inutilizações. */

const NOME = 'Relacao dos documentos.xlsx';
const br = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const ORIGEM = { EMITIDO: 'Emitido', RECEBIDO: 'Recebido' };

function aba(livro, nome, linhas, larguras) {
	const p = XLSX.utils.aoa_to_sheet(linhas);
	p['!cols'] = larguras.map((wch) => ({ wch }));
	XLSX.utils.book_append_sheet(livro, p, nome);
}

function gerar({ empresa, mes, geradoEm, linhas, inutilizacoes, resumo, observacoes }) {
	const livro = XLSX.utils.book_new();
	aba(livro, 'Resumo', [
		['Empresa', empresa.razao || empresa.nome], ['CNPJ', empresa.cnpj || ''], ['Mês', mesBr(mes)], ['Gerado em', geradoEm], [],
		['Origem', 'Tipo', 'Documentos', 'Com XML no pacote', 'Sem o XML', 'Sem autorização', 'Outros avisos', 'Valor dos autorizados'],
		...resumo.tipos.map((x) => [ORIGEM[x.origem], x.tipo, x.documentos, x.no_pacote, x.faltantes, x.pendentes, x.avisos, x.valor]),
		['Total', '', resumo.documentos, resumo.no_pacote, resumo.faltantes, resumo.pendentes, resumo.avisos], ['Inutilizações', '', resumo.inutilizacoes], [],
		...observacoes.map((o) => [o]),
	], [16, 24, 13, 20, 12, 17, 15, 22]);
	const cabecalho = ['Origem', 'Tipo', 'Série', 'Número', 'Emissão', 'Chave de acesso', 'Cliente ou fornecedor', 'Valor', 'Situação'];
	const base = (l) => [ORIGEM[l.origem], l.tipo, l.serie_nome || String(l.serie), l.numero, br(l.emissao), l.chave, l.participante, l.valor, SITUACOES[l.situacao]];
	const larguras = [10, 14, 10, 11, 12, 48, 40, 14, 16];
	aba(livro, 'Documentos', [[...cabecalho, 'No pacote', 'Observação'], ...linhas.map((l) => [...base(l), l.no_pacote ? 'Sim' : 'Não', l.falta || l.aviso || ''])], [...larguras, 10, 90]);
	const faltou = linhas.filter((l) => l.falta || l.aviso).sort((x, y) => Number(!!y.falta) - Number(!!x.falta));
	aba(livro, 'O que faltou', [[...cabecalho, 'O que é', 'Motivo'],
		...(faltou.length ? faltou.map((l) => [...base(l), l.falta ? 'Sem o XML' : 'Aviso', l.falta || l.aviso]) : [['Nada faltou neste mês.']])], [...larguras, 12, 90]);
	aba(livro, 'Inutilizações', [['Tipo', 'Série', 'Do número', 'Ao número', 'Data', 'Protocolo', 'Justificativa', 'No pacote'],
		...(inutilizacoes.length ? inutilizacoes.map((i) => [i.tipo, i.serie_nome, i.inicio, i.fim, br(i.data), i.protocolo, i.justificativa, i.xml ? 'Sim' : 'Não: XML não guardado'])
			: [['Nenhuma inutilização no mês.']])], [14, 10, 12, 12, 12, 20, 60, 24]);
	return XLSX.write(livro, { type: 'buffer', bookType: 'xlsx', compression: true });
}

module.exports = { NOME, gerar };
