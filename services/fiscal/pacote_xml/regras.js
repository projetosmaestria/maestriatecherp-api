const area = require('../../contabil/area_contador/regras');
const { NOMES_MODELO } = require('../../vendas/exportacao_lote/tabelas');
const { baseArquivo } = require('../../vendas/exportacao_lote/regras');

/*
 * Pacote mensal de XML (docs/contador/01_decisoes.md, etapa 3): regras puras, sem banco. Situação de cada documento, os
 * arquivos dele no .zip e o motivo do que ficou de fora.
 *   falta   documento que deveria ter XML e não tem (vai para "O que faltou" e para a contagem);
 *   aviso   o documento está certo no pacote, ou não tem XML mesmo, mas o contador precisa saber.
 */

const LIMITE_ANEXO = 15 * 1024 * 1024;
const JANELA_DIAS = 5; // dias depois do escolhido em que o envio automático ainda tenta
const PASTA_RECEBIDAS = 'Recebidas';
// Sem acento: programas antigos de Windows trocam as letras dos nomes dentro do .zip
const PASTAS = { 55: 'NF-e', 65: 'NFC-e', 99: 'NFS-e', 57: 'CT-e', 58: 'MDF-e', 59: 'CF-e SAT', 62: 'NFCom' };
const SITUACOES = { AUTORIZADA: 'Autorizada', CANCELADA: 'Cancelada', DENEGADA: 'Denegada', PENDENTE: 'Sem autorização' };
const SEM_XML = ['21', '22'];

const MOTIVOS = {
	falta: 'O XML não está guardado no MaestriaTech. Recupere em Faturamentos > Mais ações > Recuperar XML.',
	faltaTransporte: 'O XML não está guardado no MaestriaTech. Consulte o documento na SEFAZ pela tela dele.',
	resumo: 'O MaestriaTech só tem o resumo da SEFAZ. Dê ciência em Documentos fiscais recebidos para baixar o XML.',
	faltaRecebida: 'A nota foi lançada sem o XML. Peça o arquivo ao fornecedor ou busque em Documentos fiscais recebidos.',
	papel: 'Lançada sem chave de acesso: documento em papel ou digitado, sem XML.',
	pendente: 'Ainda sem autorização: não foi transmitida ou foi rejeitada. Não tem validade fiscal.',
	canceladaAntes: 'Cancelada no MaestriaTech antes da autorização: não tem XML.',
	semEvento: 'Cancelada, mas o XML do cancelamento não está guardado no MaestriaTech. Foi só o da autorização.',
	eventoSysnf: 'Cancelada. O XML do cancelamento do CT-e não fica no MaestriaTech: baixe na consulta do CT-e.',
	semModelo: 'Este modelo não tem XML.',
	outroDocumento: 'O XML guardado é de outra chave de acesso. Recupere o XML certo.',
};

const texto = (v) => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v ?? '')).trim();
/** XML de verdade (há bancos com texto solto na coluna); '' quando não é. */
const xmlDe = (v) => { const t = texto(v).replace(/^\uFEFF/, ''); return t.startsWith('<') ? t : ''; };
const nomeModelo = (m) => NOMES_MODELO[m] || (m ? `Modelo ${m}` : 'Documento');

class ErroPacote extends Error {
	constructor(status, mensagem) { super(mensagem); this.status = status; }
}

/** Mês pedido (AAAA-MM), do ano 2000 ao mês atual. */
function conferirMes(mes, hoje) {
	const m = String(mes || '');
	if (!area.mesValido(m) || m < '2000-01') throw new ErroPacote(422, 'Informe o mês no formato AAAA-MM.');
	if (m > hoje.slice(0, 7)) throw new ErroPacote(422, 'Escolha um mês que já começou.');
	return { mes: m, de: `${m}-01`, ate: area.ultimoDia(m) };
}

/** Situação de um documento próprio, igual à da tela inicial do Contábil. */
function classificar({ modelo, cancelada, situacoes }) {
	if (cancelada === 'S' || situacoes.includes('C')) return 'CANCELADA';
	if (situacoes.includes('D')) return 'DENEGADA';
	if (situacoes.includes('A') || (modelo === '58' && situacoes.includes('E')) || [...SEM_XML, '62'].includes(modelo)) return 'AUTORIZADA';
	return 'PENDENTE';
}

/**
 * Arquivos de um documento próprio. d: { modelo, classe, chave, serie_nome, serie, numero, autorizado (já teve autorização) };
 * x: { xml, nfse, cancelamento, carta }. Devolve { arquivos: [{ pasta, nome, conteudo }], falta, aviso }.
 */
function arquivosProprio(d, x = {}) {
	if (SEM_XML.includes(d.modelo)) return { arquivos: [], aviso: MOTIVOS.semModelo };
	if (d.classe === 'PENDENTE') return { arquivos: [], aviso: MOTIVOS.pendente };
	const transporte = ['57', '58'].includes(d.modelo);
	let modelo = d.modelo;
	let xml = xmlDe(x.xml);
	// Série de NF-e usada também para serviço: o que está guardado é a NFS-e
	if (!xml && ['55', '65'].includes(modelo) && xmlDe(x.nfse)) { xml = xmlDe(x.nfse); modelo = '99'; }
	if (!xml) {
		if (d.classe === 'CANCELADA' && !d.autorizado) return { arquivos: [], aviso: MOTIVOS.canceladaAntes };
		return { arquivos: [], falta: transporte ? MOTIVOS.faltaTransporte : MOTIVOS.falta };
	}
	const pasta = PASTAS[modelo] || nomeModelo(modelo);
	const base = baseArquivo({ ...d, prefixo: 'documento' });
	const arquivos = [{ pasta, nome: `${base}.xml`, conteudo: xml }];
	const cancelamento = d.classe === 'CANCELADA' ? xmlDe(x.cancelamento) : '';
	if (cancelamento) arquivos.push({ pasta: `${pasta}/Cancelamentos`, nome: `${base}-cancelamento.xml`, conteudo: cancelamento });
	if (xmlDe(x.carta)) arquivos.push({ pasta: `${pasta}/Cartas de correcao`, nome: `${base}-carta-de-correcao.xml`, conteudo: xmlDe(x.carta) });
	let aviso = '';
	if (d.classe === 'CANCELADA' && !cancelamento) aviso = modelo === '57' ? MOTIVOS.eventoSysnf : MOTIVOS.semEvento;
	return { arquivos, aviso };
}

/** Documento recebido. d: { modelo, chave, serie_nome, serie, numero, resumo (só o resumo da SEFAZ) }. */
function arquivosRecebido(d, conteudo) {
	const xml = xmlDe(conteudo);
	if (!xml) {
		if (d.resumo) return { arquivos: [], falta: MOTIVOS.resumo };
		return texto(d.chave).length === 44 ? { arquivos: [], falta: MOTIVOS.faltaRecebida } : { arquivos: [], aviso: MOTIVOS.papel };
	}
	return { arquivos: [{ pasta: `${PASTA_RECEBIDAS}/${PASTAS[d.modelo] || nomeModelo(d.modelo)}`, nome: `${baseArquivo({ ...d, prefixo: 'documento' })}.xml`, conteudo: xml }] };
}

/** Caminho livre no .zip: nome repetido (sem diferenciar maiúsculas) ganha um número. */
function caminhoLivre(usados, { pasta, nome }) {
	let caminho = `${pasta}/${nome}`;
	for (let i = 2; usados.has(caminho.toLowerCase()); i += 1) caminho = `${pasta}/${nome.replace(/(\.\w+)$/, `-${i}$1`)}`;
	usados.add(caminho.toLowerCase());
	return caminho;
}

const semAcento = (v) => texto(v).normalize('NFD').replace(/[\u0300-\u036f]/g, '');
function nomePacote(empresa, mes) {
	const nome = semAcento(empresa.nome).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
	return `xml-${mes}-${nome || 'empresa'}-${empresa.filial}.zip`;
}

/** Contagem por tipo e totais. linhas: as da relação de documentos. */
function resumir(linhas, inutilizacoes = []) {
	const tipos = new Map();
	for (const l of linhas) {
		const chave = `${l.origem}|${l.tipo}`;
		if (!tipos.has(chave)) tipos.set(chave, { origem: l.origem, tipo: l.tipo, documentos: 0, no_pacote: 0, faltantes: 0, pendentes: 0, avisos: 0, valor: 0 });
		const t = tipos.get(chave);
		t.documentos += 1;
		if (l.no_pacote) t.no_pacote += 1;
		if (l.falta) t.faltantes += 1;
		if (l.situacao === 'PENDENTE') t.pendentes += 1;
		else if (l.aviso) t.avisos += 1;
		if (l.situacao === 'AUTORIZADA') t.valor = Math.round((t.valor + (Number(l.valor) || 0)) * 100) / 100;
	}
	const lista = [...tipos.values()];
	const soma = (campo) => lista.reduce((s, t) => s + t[campo], 0);
	return { tipos: lista, documentos: soma('documentos'), no_pacote: soma('no_pacote'), faltantes: soma('faltantes'), pendentes: soma('pendentes'), avisos: soma('avisos'), inutilizacoes: inutilizacoes.length };
}

const plural = (q, um, varios) => `${Number(q).toLocaleString('pt-BR')} ${q === 1 ? um : varios}`;
/** Frase do resultado para o sino e o e-mail. */
function descreverResumo(r) {
	if (!r.documentos && !r.inutilizacoes) return 'Nenhum documento no mês.';
	const partes = [`${plural(r.no_pacote, 'documento', 'documentos')} com XML`];
	if (r.faltantes) partes.push(`${plural(r.faltantes, 'documento', 'documentos')} sem o XML`);
	if (r.pendentes) partes.push(plural(r.pendentes, 'documento ainda sem autorização', 'documentos ainda sem autorização'));
	if (r.avisos) partes.push(plural(r.avisos, 'outro aviso', 'outros avisos'));
	if (r.inutilizacoes) partes.push(plural(r.inutilizacoes, 'inutilização', 'inutilizações'));
	return `${partes.join(', ')}.${r.faltantes || r.pendentes || r.avisos ? ' Os detalhes estão na planilha do pacote.' : ''}`;
}

/** O envio automático roda hoje? Do dia escolhido até JANELA_DIAS depois, dentro do mesmo mês. */
function naJanela(hoje, dia) {
	const d = Number(hoje.slice(8, 10));
	const inicio = Math.min(Math.max(Number(dia) || 2, 1), 28);
	return d >= inicio && d <= inicio + JANELA_DIAS;
}
const ultimaTentativa = (hoje, dia) => !naJanela(`${hoje.slice(0, 8)}${String(Number(hoje.slice(8, 10)) + 1).padStart(2, '0')}`, dia) || hoje === area.ultimoDia(hoje.slice(0, 7));

const EMAIL_VALIDO = /^[^\s@;,<>"]+@[^\s@;,<>"]+\.[^\s@;,<>"]+$/;
/** E-mails válidos: os do parâmetro ou, sem ele, o do contador da empresa (o desktop pode gravar "=" no lugar do "@"). */
function destinatarios(parametro, contador) {
	const separar = (v) => [...new Set(texto(v).split(/[;,\s]+/).map((e) => e.trim()).filter((e) => EMAIL_VALIDO.test(e)))];
	const proprios = separar(parametro);
	return proprios.length ? { emails: proprios, origem: 'PARAMETRO' } : { emails: separar(texto(contador).replace(/=/g, '@')), origem: 'CADASTRO' };
}

module.exports = {
	LIMITE_ANEXO, JANELA_DIAS, PASTAS, SITUACOES, MOTIVOS, ErroPacote, xmlDe, nomeModelo, conferirMes, classificar, arquivosProprio, arquivosRecebido, caminhoLivre, nomePacote,
	resumir, descreverResumo, naJanela, ultimaTentativa, destinatarios, plural, mesBr: (m) => `${m.slice(5, 7)}/${m.slice(0, 4)}`, somarMeses: area.somarMeses,
};
