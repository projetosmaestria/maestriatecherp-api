const { ErroBaixa } = require('../../financeiro/baixa/banco');
const t = require('./tabelas');

/*
 * Regras puras da impressão de faturamentos em lote: leitura dos filtros da tela (os do desktop), da lista de
 * faturamentos a imprimir e o que o SAX Web consegue imprimir de cada nota. Sem banco: testadas em
 * test/vendas/impressao_faturamento.test.js.
 */

const erro = (status, mensagem, detalhes) => new ErroBaixa(status, mensagem, detalhes);
const lista = (v) => (Array.isArray(v) ? v : String(v ?? '').split(',')).map((x) => String(x).trim()).filter(Boolean);
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? Number(v) : 0);
const dataIso = (v) => {
	const s = String(v || '').trim();
	if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
	const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
	return br ? `${br[3]}-${br[2]}-${br[1]}` : '';
};

/**
 * Filtros da tela, normalizados. `hoje` (AAAA-MM-DD) é a emissão padrão, como o desktop (de hoje até hoje); "apenas
 * não impressos" começa marcado. Sem `de`/`ate` na requisição vale o padrão; com eles vazios ('') a emissão fica livre.
 */
function filtros(q = {}, hoje = '') {
	const modo = t.MODOS[q.modo] ? q.modo : 'filtros';
	const f = {
		modo,
		texto: String(q.texto || '').trim().slice(0, 100),
		nao_impressos: q.nao_impressos !== 'N',
		nao_transmitidos: q.nao_transmitidos === 'S',
		ordenar: t.ORDENACOES_TELA[q.ordenar] ? q.ordenar : 'numero',
		cidade: String(q.cidade || '').trim().slice(0, 60),
		uf: String(q.uf || '').trim().toUpperCase().slice(0, 2),
		localidade: t.LOCALIDADE_OPERADORES[q.localidade] ? q.localidade : 'igual',
		venc_de: dataIso(q.venc_de),
		venc_ate: dataIso(q.venc_ate),
		ordem: 0, expedicao: 0, empresa: 0, de: '', ate: '', transacao: null, series: [], tipo_transacao: '', vendedor: 0,
	};
	if (modo === 'ordem') {
		f.ordem = inteiro(q.ordem_fatur);
		if (!f.ordem) throw erro(422, 'Informe a ordem de faturamento.');
	} else if (modo === 'expedicao') {
		f.expedicao = inteiro(q.expedicao);
		if (!f.expedicao) throw erro(422, 'Informe a expedição.');
	} else {
		f.empresa = inteiro(q.empresa);
		f.de = q.de === undefined ? hoje : dataIso(q.de);
		f.ate = q.ate === undefined ? hoje : dataIso(q.ate);
		// Transação "empresa/código" (a mesma transação pode existir em mais de uma empresa)
		const tr = String(q.transacao || '').match(/^(\d+)\/(\d+)$/);
		f.transacao = tr ? { filial: Number(tr[1]), codigo: Number(tr[2]) } : null;
		f.series = [...new Set(lista(q.series).map(inteiro).filter((n) => n > 0))];
		f.tipo_transacao = t.TIPOS_TRANSACAO[String(q.tipo_transacao || '').toUpperCase()] ? String(q.tipo_transacao).toUpperCase() : '';
		f.vendedor = inteiro(q.vendedor);
	}
	return f;
}

/** Faturamentos a imprimir (códigos distintos, na ordem pedida). 422 sem nenhum ou acima do limite. */
function notas(valor) {
	const codigos = [...new Set(lista(valor).map(inteiro).filter((n) => n > 0))];
	if (!codigos.length) throw erro(422, 'Marque ao menos um faturamento para imprimir.');
	if (codigos.length > t.LIMITE_IMPRESSAO) throw erro(422, `Marque no máximo ${t.LIMITE_IMPRESSAO} faturamentos por impressão (foram ${codigos.length}).`);
	return codigos;
}

/** Opções da impressão: junta os boletos (2ª via) depois de cada DANFE e marca os faturamentos como impressos. */
function opcoesImpressao(b = {}) {
	const sim = (v, padrao) => (v === undefined ? padrao : v === true || v === 'S');
	return { boletos: sim(b.boletos, false), marcar: sim(b.marcar, true) };
}

/**
 * O que o SAX Web imprime de uma nota: '' quando imprime o DANFE, ou o motivo de não imprimir.
 * nota: { tipo_impressao, origem, situacao_nfe, tem_xml }.
 */
function motivoSemDanfe(nota) {
	if (nota.tipo_impressao === 'PE') return 'impressão personalizada da série: imprima pelo MaestriaTech desktop';
	if (nota.tipo_impressao === 'DS') return 'DANFSe (nota de serviço): imprima pelo MaestriaTech desktop';
	if (nota.tipo_impressao !== 'DN') return 'a série não imprime DANFE';
	if (nota.origem === 'T') return 'NF-e de terceiros: o DANFE fica com quem a emitiu';
	if (nota.situacao_nfe === 'N' || nota.situacao_nfe === 'P') return 'NF-e ainda não transmitida';
	if (nota.situacao_nfe === 'R') return 'NF-e rejeitada';
	if (nota.situacao_nfe === 'T') return 'NF-e aguardando o retorno da Receita';
	if (!['A', 'C', 'D'].includes(nota.situacao_nfe)) return 'NF-e sem autorização';
	if (!nota.tem_xml) return 'o XML autorizado não está guardado no banco (exporte-o pelo MaestriaTech desktop)';
	return '';
}

module.exports = { erro, filtros, notas, opcoesImpressao, motivoSemDanfe, dataIso };
