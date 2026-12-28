/*
 * Conferência do mês (docs/contador/01_decisoes.md, etapa 5): regras puras, sem banco. Cada item tem uma situação:
 *   GRAVE   vai impedir o fechamento do mês (documento sem autorização, espelho pendente, bloqueio do SPED);
 *   AVISO   precisa ser visto, mas não impede;
 *   OK, NEUTRO (não se aplica) e BLOQUEADO (o usuário não tem a permissão da tela de origem).
 */

const SITUACOES = { GRAVE: 'Resolver', AVISO: 'Conferir', OK: 'Em dia', NEUTRO: 'Não se aplica', BLOQUEADO: 'Sem permissão' };
const MAX_EXEMPLOS = 30;

const n = (v) => Number(v) || 0;
const numero = (v) => n(v).toLocaleString('pt-BR');
const plural = (q, um, varios) => `${numero(q)} ${n(q) === 1 ? um : varios}`;

const item = (chave, titulo, situacao, texto, extra = {}) => ({
	chave, titulo, situacao, situacao_nome: SITUACOES[situacao], texto, quantidade: 0, ...extra, exemplos: (extra.exemplos || []).slice(0, MAX_EXEMPLOS),
});
const bloqueado = (chave, titulo, codigo) => item(chave, titulo, 'BLOQUEADO', 'Você não tem permissão para ver este item.', { codigo });
/** Item de contagem: com ocorrências fica na situação pedida; sem nenhuma, OK. */
const contagem = (chave, titulo, quantidade, { situacao = 'AVISO', texto, ok, exemplos }) => (n(quantidade) > 0
	? item(chave, titulo, situacao, texto, { quantidade: n(quantidade), exemplos }) : item(chave, titulo, 'OK', ok));

const nomeDocumento = (d) => [`${d.tipo} ${d.numero || 'sem número'}`, d.serie_nome ? `série ${d.serie_nome}` : '', d.participante].filter(Boolean).join(' · ');

/**
 * Itens dos documentos, a partir das linhas do pacote de XML (services/fiscal/pacote_xml). seriesNfse: códigos das séries que
 * autorizam NFS-e pelo SAX; a NFS-e das outras é emitida fora dele e não pode impedir o fechamento, só avisa.
 */
function itensDocumentos(linhas, seriesNfse = new Set()) {
	const semAutorizacao = linhas.filter((l) => l.situacao === 'PENDENTE');
	const fora = semAutorizacao.filter((l) => l.modelo === '99' && !seriesNfse.has(n(l.serie)));
	const pendentes = semAutorizacao.filter((l) => !fora.includes(l));
	const emitidos = linhas.filter((l) => l.origem === 'EMITIDO' && l.falta);
	const recebidos = linhas.filter((l) => l.origem !== 'EMITIDO' && l.falta);
	const exemplos = (lista, motivo) => lista.map((l) => `${nomeDocumento(l)}${motivo && l.falta ? `: ${l.falta}` : ''}`);
	return [
		contagem('sem_autorizacao', 'Documentos sem autorização', pendentes.length, {
			situacao: 'GRAVE', texto: `${plural(pendentes.length, 'documento emitido no mês não foi autorizado', 'documentos emitidos no mês não foram autorizados')}. Transmita, corrija ou exclua.`,
			ok: 'Todos os documentos emitidos no mês foram autorizados, cancelados ou denegados.', exemplos: exemplos(pendentes),
		}),
		...(fora.length ? [contagem('nfse_fora', 'NFS-e emitidas fora do MaestriaTech', fora.length, {
			texto: `${plural(fora.length, 'NFS-e é de série que não autoriza', 'NFS-e são de séries que não autorizam')} pelo MaestriaTech. Confira se foram emitidas no portal da prefeitura.`, exemplos: exemplos(fora),
		})] : []),
		contagem('xml_emitidos', 'XML dos documentos emitidos', emitidos.length, {
			texto: `${plural(emitidos.length, 'documento está sem o XML guardado', 'documentos estão sem o XML guardado')} no MaestriaTech.`, ok: 'Nenhum XML faltando.', exemplos: exemplos(emitidos, true),
		}),
		contagem('xml_recebidos', 'XML das notas recebidas', recebidos.length, {
			texto: `${plural(recebidos.length, 'nota recebida está sem o XML guardado', 'notas recebidas estão sem o XML guardado')} no MaestriaTech.`, ok: 'Nenhum XML faltando.', exemplos: exemplos(recebidos, true),
		}),
	];
}

const descreverFaixa = (f) => (f.inicio === f.fim ? `número ${numero(f.inicio)}` : `números ${numero(f.inicio)} a ${numero(f.fim)}`);

/**
 * Trecho da numeração a conferir no mês: do número seguinte ao último usado antes do mês até o maior do mês. `anterior` é o
 * maior número usado antes (0 = série nova: começa no menor número do mês). Nulo quando a série não foi usada no mês.
 */
function trechoDoMes({ menor, maior, anterior }) {
	if (!n(maior)) return null;
	return { de: Math.max(1, n(anterior) ? Math.min(n(anterior) + 1, n(menor)) : n(menor)), ate: n(maior) };
}

/** series: [{ nome, livres: [{ inicio, fim, quantidade }] }] */
function itemNumeracao(series) {
	const total = series.reduce((s, x) => s + x.livres.reduce((t, f) => t + f.quantidade, 0), 0);
	if (!series.length) return item('numeracao', 'Numeração das notas', 'NEUTRO', 'Nenhuma NF-e ou NFC-e própria emitida no mês.');
	return contagem('numeracao', 'Numeração das notas', total, {
		texto: `${plural(total, 'número pulado', 'números pulados')} de NF-e ou NFC-e, sem nota e sem inutilização.`, ok: 'A numeração das NF-e e NFC-e do mês está completa.',
		exemplos: series.flatMap((s) => s.livres.map((f) => `Série ${s.nome}: ${descreverFaixa(f)}`)),
	});
}

/** Bloqueios e avisos da validação de um SPED. */
function itemSped(chave, titulo, { bloqueios = [], avisos = [] }) {
	const frases = (lista) => lista.map((x) => `${x.grupo}: ${x.mensagem}${n(x.quantidade) > 1 ? ` (${numero(x.quantidade)})` : ''}`);
	if (bloqueios.length) return item(chave, titulo, 'GRAVE', `${plural(bloqueios.length, 'problema impede', 'problemas impedem')} a geração do arquivo.`, { quantidade: bloqueios.length, exemplos: frases(bloqueios) });
	if (avisos.length) return item(chave, titulo, 'AVISO', `O arquivo pode ser gerado, com ${plural(avisos.length, 'aviso', 'avisos')} para conferir.`, { quantidade: avisos.length, exemplos: frases(avisos) });
	return item(chave, titulo, 'OK', 'Nenhum problema encontrado: o arquivo pode ser gerado.');
}

/** Estoque do bloco K. leiaute: o da empresa; apuracao: { situacao, itens, negativos } do mês ou nulo. */
function itemBlocoK(leiaute, apuracao) {
	const titulo = 'Estoque do bloco K';
	if (!apuracao && (!leiaute || leiaute === 'NAO_GERA')) return item('bloco_k', titulo, 'NEUTRO', 'A empresa não gera o bloco K.');
	if (!apuracao) return item('bloco_k', titulo, 'AVISO', 'O estoque do mês ainda não foi apurado.', { quantidade: 1 });
	const negativos = n(apuracao.negativos) ? ` ${plural(apuracao.negativos, 'produto está negativo e não vai', 'produtos estão negativos e não vão')} no arquivo.` : '';
	if (apuracao.situacao !== 'FECHADA') return item('bloco_k', titulo, 'AVISO', `O estoque foi apurado, mas o mês não foi fechado.${negativos}`, { quantidade: 1 });
	return negativos ? item('bloco_k', titulo, 'AVISO', `Mês fechado.${negativos}`, { quantidade: n(apuracao.negativos) }) : item('bloco_k', titulo, 'OK', 'O estoque do mês foi apurado e fechado.');
}

module.exports = { SITUACOES, MAX_EXEMPLOS, n, plural, item, bloqueado, contagem, itensDocumentos, trechoDoMes, itemNumeracao, itemSped, itemBlocoK, descreverFaixa };
