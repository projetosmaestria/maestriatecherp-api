const nodemailer = require('nodemailer');
const b = require('../dfe/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const parametros = require('../../../utils/parametros_cliente');
const pacote = require('./index');
const { semEstrutura } = require('./leitura');

const { regras } = pacote;

/*
 * Envio automático do pacote mensal de XML ao contador, por empresa (empresa_parametros.pacote_xml_*; desligado por padrão).
 * Roda todo dia (cron.js) e envia o mês anterior a partir do dia escolhido, com uma tentativa por dia dentro da janela.
 *   - pacote_xml_envio tem um registro por empresa e mês (chave única): é a reserva que impede enviar duas vezes, mesmo com
 *     duas instâncias da API;
 *   - se a API parar no meio, não dá para saber se o e-mail saiu: o registro vira INTERROMPIDO, não reenvia e avisa;
 *   - as notas recebidas não entram (são opção de quem baixa o pacote pela tela).
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const n = (v) => Number(v) || 0;
const COLUNAS = ['pacote_xml_envio', 'pacote_xml_dia', 'pacote_xml_email'];
const PERMISSAO = '368.01';
const TIPO_AVISO = 'PACOTE_XML';

const SQL_CONFIG = () => `SELECT e.FILIAL filial, TRIM(COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.RAZAO_SOCIAL)) nome, TRIM(e.EMA_CON) email_contador,
	p.pacote_xml_envio envio, p.pacote_xml_dia dia, p.pacote_xml_email email FROM ${PRI()}.empresas e LEFT JOIN ${PRI()}.empresa_parametros p ON p.empresa_id = e.FILIAL`;

const estruturaPronta = async () => (await parametros.colunasExistentes('empresa_parametros', COLUNAS)).length === COLUNAS.length;

/** Situação do envio automático de uma empresa, para a janela do pacote. */
async function situacao(filial) {
	if (!(await estruturaPronta())) return { disponivel: false, envio: 'NAO_ENVIAR', dia: 2, destinatarios: [], envios: [] };
	const [c] = await b.consultar(`${SQL_CONFIG()} WHERE e.FILIAL = :filial`, { filial: n(filial) });
	if (!c) throw new regras.ErroPacote(404, 'Empresa não encontrada.');
	let envios = [];
	try {
		envios = await b.consultar(`SELECT MES mes, TIPO tipo, SITUACAO situacao, DESTINATARIOS destinatarios, DOCUMENTOS documentos, FALTANTES faltantes, ANEXADO anexado, MENSAGEM mensagem,
			DATE_FORMAT(COALESCE(FIM, INICIO), '%Y-%m-%d %H:%i') data FROM ${PRI()}.pacote_xml_envio WHERE EMPRESA_ID = :filial ORDER BY MES DESC LIMIT 6`, { filial: n(filial) });
	} catch (e) {
		if (!semEstrutura(e)) throw e;
	}
	const para = regras.destinatarios(c.email, c.email_contador);
	return { disponivel: true, envio: c.envio || 'NAO_ENVIAR', dia: n(c.dia) || 2, destinatarios: para.emails, origem_destinatarios: para.origem, envios };
}

/** Usuários ativos: os contadores com a permissão e a empresa liberada, ou os supervisores. */
async function usuarios(tipo, filial) {
	const ativo = "v.ATIVO = 'S' AND v.ACESSO = 'S' AND v.BLOQUEADO <> 'S'";
	const linhas = tipo === 'CONTADOR'
		? await b.consultar(`SELECT v.CODIGO codigo FROM ${PUB()}.cad_vend v WHERE ${ativo} AND v.TIPO_ACESSO = 'CONTADOR' AND (v.ACESSO_VALIDO_ATE IS NULL OR v.ACESSO_VALIDO_ATE >= :hoje)
			AND EXISTS (SELECT 1 FROM ${PRI()}.permissoes p WHERE p.VENDEDOR = v.CODIGO AND p.OPCOES = :permissao)
			AND EXISTS (SELECT 1 FROM ${PRI()}.usuario_filial f WHERE f.LIG_ID_USUARIO = v.CODIGO AND f.LIG_ID_FILIAL = :filial)`, { hoje: pacote.hojeSP(), permissao: PERMISSAO, filial })
			.catch((e) => { if (semEstrutura(e)) return []; throw e; })
		: await b.consultar(`SELECT v.CODIGO codigo FROM ${PUB()}.cad_vend v WHERE ${ativo} AND v.SUPERVISOR = 'S'`);
	return linhas.map((l) => n(l.codigo));
}

/** Avisa no sino; a falha de um aviso não muda o resultado do envio. */
async function avisar(codigos, { filial, mes, titulo, mensagem }, { criar }) {
	for (const u of codigos) {
		try {
			await criar(u, { tipo: TIPO_AVISO, titulo: titulo.slice(0, 150), mensagem, link: `accounting/home?pacote=${mes}&filial=${filial}`, registroTabela: 'pacote_xml_envio', registroId: `${filial}:${mes}` });
		} catch (e) { console.error('[Pacote de XML] aviso no sino:', e.message); }
	}
}

/** Reserva o mês. Devolve { id, tentativa }, { interrompido: true } ou null (já enviado, já tentado hoje ou de outra instância). */
async function reservar(filial, mes, tipo, hoje) {
	const [r] = await b.consultar(`SELECT ID id, SITUACAO situacao, TENTATIVAS tentativas, DATE_FORMAT(INICIO, '%Y-%m-%d') inicio FROM ${PRI()}.pacote_xml_envio WHERE EMPRESA_ID = :filial AND MES = :mes`, { filial, mes });
	if (!r) {
		try {
			const id = await b.inserir(`INSERT INTO ${PRI()}.pacote_xml_envio (EMPRESA_ID, MES, TIPO, INICIO) VALUES (:filial, :mes, :tipo, NOW())`, { filial, mes, tipo });
			return { id, tentativa: 1 };
		} catch (e) {
			if (e.name === 'SequelizeUniqueConstraintError' || /Duplicate entry/i.test(e.message)) return null;
			throw e;
		}
	}
	if (r.inicio >= hoje) return null;
	if (r.situacao === 'PROCESSANDO') {
		const mudou = await b.executar(`UPDATE ${PRI()}.pacote_xml_envio SET SITUACAO = 'INTERROMPIDO', FIM = NOW(), MENSAGEM = 'O envio parou no meio e não foi repetido.' WHERE ID = :id AND SITUACAO = 'PROCESSANDO'`, { id: r.id });
		return mudou ? { interrompido: true } : null;
	}
	if (r.situacao !== 'ERRO') return null;
	const pegou = await b.executar(`UPDATE ${PRI()}.pacote_xml_envio SET SITUACAO = 'PROCESSANDO', TIPO = :tipo, TENTATIVAS = TENTATIVAS + 1, INICIO = NOW(), FIM = NULL, MENSAGEM = ''
		WHERE ID = :id AND SITUACAO = 'ERRO' AND TENTATIVAS = :tentativas`, { id: r.id, tipo, tentativas: r.tentativas });
	return pegou ? { id: r.id, tentativa: n(r.tentativas) + 1 } : null;
}

const gravar = (id, situacaoFinal, { para = [], resumo = {}, tamanho = 0, anexado = false, mensagem = '' }) => b.executar(`UPDATE ${PRI()}.pacote_xml_envio
	SET SITUACAO = :situacao, FIM = NOW(), DESTINATARIOS = :para, DOCUMENTOS = :documentos, FALTANTES = :faltantes, TAMANHO = :tamanho, ANEXADO = :anexado, MENSAGEM = :mensagem WHERE ID = :id`, {
	id, situacao: situacaoFinal, para: para.join('; ').slice(0, 500), documentos: n(resumo.no_pacote), faltantes: n(resumo.faltantes), tamanho, anexado: anexado ? 'S' : 'N', mensagem: String(mensagem).slice(0, 500),
});

/** Texto do e-mail ao contador. */
function textoEmail(empresa, mes, resumo, { anexado, vazio }) {
	const linhas = ['Olá!', ''];
	if (vazio) linhas.push(`A empresa ${empresa.razao || empresa.nome} (CNPJ ${empresa.cnpj}) não tem documentos fiscais emitidos no MaestriaTech em ${regras.mesBr(mes)}.`);
	else {
		linhas.push(anexado ? `Segue em anexo o pacote de XML de ${regras.mesBr(mes)} da empresa ${empresa.razao || empresa.nome} (CNPJ ${empresa.cnpj}).`
			: `O pacote de XML de ${regras.mesBr(mes)} da empresa ${empresa.razao || empresa.nome} (CNPJ ${empresa.cnpj}) passou de 15 MB e não coube no e-mail. Baixe no MaestriaTech em Contábil e Escrita > Tela Inicial > Pacote do mês, ou peça à empresa.`);
		linhas.push('', regras.descreverResumo(resumo));
	}
	return [...linhas, '', 'Mensagem automática do MaestriaTech. Dúvidas sobre os documentos: responda a este e-mail para falar com a empresa.'].join('\n');
}

const real = () => ({
	criar: require('../../../utils/notificacao').criar,
	smtp: require('../../../controllers/financeiro/faturamento_acoes').smtpDaEmpresa,
	enviar: (transporte, mensagem) => nodemailer.createTransport(transporte).sendMail(mensagem),
	montar: pacote.montar,
});

/** Envio de uma empresa no dia. config: linha de SQL_CONFIG. Devolve a situação ('CONCLUIDO', 'ERRO', 'INTERROMPIDO') ou null. */
async function enviarEmpresa(config, hoje, deps = real()) {
	const filial = n(config.filial);
	const tipo = config.envio;
	if (!['AVISO_SINO', 'EMAIL'].includes(tipo) || !regras.naJanela(hoje, config.dia)) return null;
	const mes = regras.somarMeses(hoje.slice(0, 7), -1);
	const reserva = await reservar(filial, mes, tipo, hoje);
	if (!reserva) return null;
	const alvo = { filial, mes };
	const nome = `${config.nome} (${regras.mesBr(mes)})`;
	const supervisores = (titulo, mensagem) => usuarios('SUPERVISOR').then((u) => avisar(u, { ...alvo, titulo, mensagem }, deps));
	if (reserva.interrompido) {
		await supervisores(`Pacote de XML interrompido: ${nome}`, 'O envio automático ao contador parou no meio. Para não mandar duas vezes, o MaestriaTech não repete sozinho. Confirme com o contador e, se ele não recebeu, baixe o pacote pela tela e envie.');
		return 'INTERROMPIDO';
	}

	let p = null;
	let saiu = false;
	const feito = {};
	try {
		p = await deps.montar({ filial, mes }, { visivelNotas: '', completa: true }, { arquivo: tipo === 'EMAIL', hoje });
		feito.resumo = p.resumo;
		const descricao = regras.descreverResumo(p.resumo);
		const vazio = !p.resumo.documentos && !p.resumo.inutilizacoes;
		if (tipo === 'EMAIL') {
			const para = regras.destinatarios(config.email, config.email_contador).emails;
			if (!para.length) throw new regras.ErroPacote(422, 'Nenhum e-mail válido para o contador. Informe-o em Parâmetros > Empresas > Parâmetros da empresa > Contábil: pacote de XML do contador.');
			feito.para = para;
			const smtp = await deps.smtp(filial);
			if (smtp.erro) throw new regras.ErroPacote(422, smtp.erro);
			feito.tamanho = p.tamanho;
			feito.anexado = !vazio && p.tamanho <= regras.LIMITE_ANEXO;
			const r = await deps.enviar(smtp.transporte, {
				from: smtp.de, to: para, subject: `XML de ${regras.mesBr(mes)} - ${p.empresa.razao || p.empresa.nome}`, text: textoEmail(p.empresa, mes, p.resumo, { anexado: feito.anexado, vazio }),
				attachments: feito.anexado ? [{ filename: p.nome, path: p.caminho }] : [],
			});
			saiu = true;
			const recusados = ((r && r.rejected) || []).map((x) => (x && x.address) || x);
			if (recusados.length) feito.mensagem = `O servidor recusou: ${recusados.join(', ')}.`;
		} else {
			const contadores = await usuarios('CONTADOR', filial);
			await avisar(contadores.length ? contadores : await usuarios('SUPERVISOR'), {
				...alvo, titulo: `Pacote de XML pronto para baixar: ${nome}`, mensagem: `${descricao}\nPara baixar: Contábil e Escrita > Tela Inicial > Pacote do mês.${contadores.length ? '' : '\nNenhum contador tem acesso a esta empresa, por isso o aviso veio para os supervisores.'}`,
			}, deps);
			saiu = true;
			if (!contadores.length) feito.mensagem = 'Sem contador com acesso à empresa: o aviso foi para os supervisores.';
		}
		await gravar(reserva.id, 'CONCLUIDO', feito);
		const pendencias = [feito.mensagem && tipo === 'EMAIL' ? feito.mensagem : '', p.resumo.faltantes ? `${regras.plural(p.resumo.faltantes, 'documento está', 'documentos estão')} sem o XML guardado no MaestriaTech. Baixe o pacote para ver a lista e recupere os XML em Faturamentos.` : ''].filter(Boolean);
		if (pendencias.length) await supervisores(`Pacote de XML com pendências: ${nome}`, `${tipo === 'EMAIL' ? 'O pacote foi enviado ao contador.' : 'O contador foi avisado do pacote.'}\n${pendencias.join('\n')}`);
		return 'CONCLUIDO';
	} catch (e) {
		// Já saiu: fica como está (PROCESSANDO vira INTERROMPIDO no dia seguinte), sem reenviar
		if (saiu) throw e;
		const mensagem = e instanceof regras.ErroPacote ? e.message : `Não foi possível enviar: ${String(e.message || e).slice(0, 300)}`;
		await gravar(reserva.id, 'ERRO', { ...feito, anexado: false, mensagem });
		const ultima = regras.ultimaTentativa(hoje, config.dia);
		if (reserva.tentativa === 1 || ultima) {
			await supervisores(`Pacote de XML não enviado: ${nome}`, `${mensagem}\n${ultima ? 'Foi a última tentativa deste mês. Baixe o pacote pela tela e envie ao contador.' : 'O MaestriaTech tenta de novo amanhã.'}`);
		}
		return 'ERRO';
	} finally {
		if (p) p.descartar();
	}
}

/** Todas as empresas (filiais) ativas do banco atual. */
async function enviarBanco({ hoje = pacote.hojeSP(), deps } = {}) {
	if (!(await estruturaPronta())) return [];
	const empresas = await b.consultar(`${SQL_CONFIG()} WHERE COALESCE(e.ATIVO, 'S') <> 'N' AND p.pacote_xml_envio <> 'NAO_ENVIAR' ORDER BY e.FILIAL`);
	const r = [];
	for (const e of empresas) {
		try { r.push({ filial: n(e.filial), situacao: await enviarEmpresa(e, hoje, deps || real()) }); } catch (erro) {
			console.error(`[Pacote de XML] empresa ${e.filial}:`, erro.message || erro);
			r.push({ filial: n(e.filial), situacao: 'FALHA' });
		}
	}
	return r;
}

module.exports = { situacao, enviarEmpresa, enviarBanco, textoEmail };
