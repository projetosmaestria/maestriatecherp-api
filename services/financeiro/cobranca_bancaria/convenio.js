const crypto = require('crypto');
const { b, T, ErroCobranca, texto, digitos, n, sn, agoraTexto, data, semTabela, semColuna } = require('./comum');
const cofre = require('./cofre');
const bancos = require('./bancos');
const certificado = require('../../fiscal/dfe/certificado');

/*
 * Convênio de cobrança registrada (cobranca_convenio, um por tipo de recebimento) + os campos do desktop que valem
 * para os dois lados (tip_rece: QUEM_NOSSONUM, PROX_NOSSO_NUM, CEDENTE, COBRANCA_SAXWEB).
 *
 * Opções do usuário:
 *   Quem gera o nosso número   B = banco (o Sicoob devolve no registro) | C = SAX Web (sequência PROX_NOSSO_NUM com trava)
 *   Registro no banco          A = automático (padrão: todo título novo do tipo, de qualquer rotina) | M = manual
 *   Pix no boleto              S (padrão) | N
 * Ativar o convênio marca tip_rece.COBRANCA_SAXWEB = 'S' (o desktop deixa de gerar boleto novo, remessa e registro por
 * API desse tipo); desativar volta para 'N'.
 * Credenciais e certificado ficam cifrados (cofre.js) e nunca voltam para a tela: ela recebe titular, documento e validade.
 * Cada banco diz como autentica (capacidades.credenciais): "certificado" (Sicoob: client_id + certificado A1) ou
 * "usuario_senha" (Cresol: usuário e senha do cooperado; ao ligar sem informar, copia os do SAX desktop do tipo).
 */

const SELECT = () => `SELECT c.*, t.CODIGO AS TIPO_CODIGO, TRIM(t.NOME) AS TIPO_NOME, t.FILIAL AS TIPO_FILIAL, IFNULL(t.CONTA, 0) AS TIPO_CONTA,
	IFNULL(t.QUEM_NOSSONUM, 'C') AS QUEM_NOSSONUM, IFNULL(t.SEQ_REMESSA, 1) AS SEQ_REMESSA, IFNULL(t.BAIXAR_DEVOLVER, 'N') AS BAIXAR_DEVOLVER, IFNULL(t.DIAS_BAIXA_DEVOLUCAO, 0) AS DIAS_BAIXA_DEVOLUCAO, IFNULL(t.PROX_NOSSO_NUM, 1) AS PROX_NOSSO_NUM, IFNULL(t.ULT_NOSSO_NUM, 0) AS ULT_NOSSO_NUM,
	TRIM(IFNULL(t.CEDENTE, '')) AS CEDENTE, IFNULL(t.COBRANCA, 'N') AS TIPO_COBRANCA, IFNULL(t.COBRANCA_SAXWEB, 'N') AS COBRANCA_SAXWEB,
	IFNULL(t.ATIVO, 'S') AS TIPO_ATIVO, TRIM(IFNULL(m.NOME, '')) AS CONTA_NOME, TRIM(IFNULL(m.BANCO, '')) AS CONTA_BANCO,
	TRIM(IFNULL(m.AGENCIA, '')) AS CONTA_AGENCIA, TRIM(IFNULL(m.CONTA, '')) AS CONTA_NUMERO, IFNULL(m.FILIAL, 0) AS CONTA_FILIAL
	FROM ${T.tipo()} t LEFT JOIN ${T.convenio()} c ON c.TIPO_RECEBIMENTO_ID = t.CODIGO LEFT JOIN ${T.conta()} m ON m.CODIGO = t.CONTA`;

/** Linha do tipo de recebimento com o convênio (campos do convênio nulos quando ainda não configurado). */
async function lerLinha(tipo, t = null, { travar = false } = {}) {
	try {
		const [l] = await b.consultar(`${SELECT()} WHERE t.CODIGO = :tipo ${travar ? 'FOR UPDATE' : ''}`, { tipo: n(tipo) }, t);
		return l || null;
	} catch (e) {
		if (semTabela(e) || /COBRANCA_SAXWEB/.test(String(e.message))) {
			throw new ErroCobranca(409, 'A cobrança registrada ainda não foi instalada no banco desta empresa (script_cobranca_bancaria.sql). Fale com o suporte da Xkey.', { semScript: true });
		}
		throw e;
	}
}

const filialDe = (l) => n(l.TIPO_FILIAL) || n(l.CONTA_FILIAL) || 1;

/** Convênio pronto para o motor (sem segredos). */
function montar(l) {
	if (!l) return null;
	return {
		id: n(l.ID), tipo: n(l.TIPO_CODIGO), tipo_nome: l.TIPO_NOME, filial: filialDe(l), configurado: !!l.ID,
		banco: texto(l.BANCO) || digitos(l.CONTA_BANCO).slice(0, 3), canal: texto(l.CANAL) || 'API', ambiente: texto(l.AMBIENTE) || 'P',
		numero_cliente: texto(l.NUMERO_CLIENTE), modalidade: n(l.MODALIDADE) || 1, conta_corrente: texto(l.CONTA_CORRENTE),
		layout_arquivo: texto(l.LAYOUT_ARQUIVO), layout_lote: texto(l.LAYOUT_LOTE), arquivo_teste: sn(l.ARQUIVO_TESTE),
		seq_remessa: n(l.SEQ_REMESSA) || 1,
		// Prazo de baixa/devolução do boleto no banco (desktop: "Baixar/devolver" do tipo de recebimento); 0 = padrão do banco
		dias_baixa: sn(l.BAIXAR_DEVOLVER) === 'S' ? n(l.DIAS_BAIXA_DEVOLUCAO) : 0,
		registro: texto(l.REGISTRO) || 'A', registrar_a_partir_de: data(l.REGISTRAR_A_PARTIR_DE), pix: l.ID ? sn(l.PIX) : 'S', enviar_pdf: sn(l.ENVIAR_PDF),
		certificado_origem: texto(l.CERTIFICADO_ORIGEM) || 'P',
		ativo: sn(l.ATIVO) === 'S' && sn(l.COBRANCA_SAXWEB) === 'S',
		quem_nosso_numero: texto(l.QUEM_NOSSONUM) === 'B' ? 'B' : 'C', proximo_nosso_numero: n(l.PROX_NOSSO_NUM) || 1, ultimo_nosso_numero: n(l.ULT_NOSSO_NUM),
		conta: { codigo: n(l.TIPO_CONTA), nome: l.CONTA_NOME, banco: l.CONTA_BANCO, agencia: l.CONTA_AGENCIA, numero: l.CONTA_NUMERO },
		cedente: texto(l.CEDENTE),
		webhook: { chave: texto(l.WEBHOOK_CHAVE), id: texto(l.WEBHOOK_ID), situacao: texto(l.WEBHOOK_SITUACAO) },
		conferido_ate: data(l.CONFERIDO_ATE), ultima_conferencia: l.ULTIMA_CONFERENCIA || null, ultimo_teste: l.ULTIMO_TESTE || null,
		ultima_mensagem: texto(l.ULTIMA_MENSAGEM), atualizado_por: n(l.ATUALIZADO_POR) || n(l.CRIADO_POR),
		credenciais: {
			// "certificado" sozinho seria tirado da resposta pelo filtro de credenciais (utils/credenciais.js)
			client_id: !!l.CLIENT_ID_CIFRADO, certificado_enviado: !!l.CERTIFICADO_CIFRADO,
			// Usuário e senha da API gravados (bancos com login por usuário e senha, ex.: Cresol); login_desktop vem de ler()
			login_api: !!(l.USUARIO_API_CIFRADO && l.SENHA_API_CIFRADA), login_desktop: false,
			titular: texto(l.CERTIFICADO_TITULAR), documento: texto(l.CERTIFICADO_DOCUMENTO), validade: l.CERTIFICADO_VALIDADE || null,
		},
		cifrado: {
			clientId: l.CLIENT_ID_CIFRADO || null, pfx: l.CERTIFICADO_CIFRADO || null, senha: l.CERTIFICADO_SENHA_CIFRADA || null,
			usuario: l.USUARIO_API_CIFRADO || null, senhaApi: l.SENHA_API_CIFRADA || null,
		},
	};
}

async function ler(tipo, t = null, opcoes = {}) {
	const l = await lerLinha(tipo, t, opcoes);
	if (!l) throw new ErroCobranca(404, `Tipo de recebimento ${tipo} não encontrado.`);
	const c = montar(l);
	c.credenciais.login_desktop = !!(await loginDesktop(c, t));
	return c;
}

const perfilOuNulo = (banco) => { try { return bancos.perfil(banco); } catch (e) { return null; } };
const credenciaisDo = (perfil) => (perfil && perfil.capacidades && perfil.capacidades.credenciais) || 'certificado';

/**
 * Usuário e senha que o SAX desktop guarda no tipo de recebimento para a API do banco (Cresol: USUARIO_CRESOL e
 * SENHA_CRESOL). null quando o banco não tem ou o tipo não tem os dois preenchidos.
 */
async function loginDesktop(c, t = null) {
	const perfil = perfilOuNulo(c.banco);
	if (!perfil || !perfil.loginDesktop) return null;
	try {
		const [l] = await b.consultar(`SELECT TRIM(IFNULL(${perfil.loginDesktop.usuario}, '')) AS usuario, TRIM(IFNULL(${perfil.loginDesktop.senha}, '')) AS senha
			FROM ${T.tipo()} WHERE CODIGO = :tipo`, { tipo: c.tipo }, t);
		return l && l.usuario && l.senha ? { usuario: l.usuario, senha: l.senha } : null;
	} catch (e) {
		if (semColuna(e)) return null;
		throw e;
	}
}

/** Convênios ativos (para as rotinas). */
async function ativos(t = null) {
	try {
		const linhas = await b.consultar(`${SELECT()} WHERE c.ATIVO = 'S' AND t.COBRANCA_SAXWEB = 'S' ORDER BY c.ID`, {}, t);
		return linhas.map(montar);
	} catch (e) {
		if (semTabela(e) || /COBRANCA_SAXWEB/.test(String(e.message))) return [];
		throw e;
	}
}

/** Convênio do tipo de recebimento, só se ativo (null quando o tipo não é cobrado pelo SAX Web). */
async function ativoDoTipo(tipo, t = null) {
	try {
		const l = await lerLinha(tipo, t);
		const c = montar(l);
		return c && c.configurado && c.ativo ? c : null;
	} catch (e) {
		if (e.semScript) return null;
		throw e;
	}
}

/** Endereço do webhook mostrado na tela (o banco chama a API com o CNPJ da empresa no caminho). */
function urlWebhook(c, cnpj) {
	if (!c.webhook.chave) return '';
	const base = texto(process.env.API_URL_PUBLICA || process.env.COBRANCA_WEBHOOK_BASE || '').replace(/\/+$/, '');
	if (!base) return '';
	return `${base}${cnpj ? `/cnpj/${digitos(cnpj)}` : ''}/cobranca_bancaria/webhook/${c.webhook.chave}`;
}

/** O que a tela recebe (nada cifrado). */
function paraTela(c, { cnpj = '' } = {}) {
	const { cifrado, ...resto } = c;
	const validade = c.credenciais.validade ? new Date(c.credenciais.validade) : null;
	return {
		...resto,
		webhook: { ...c.webhook, url: urlWebhook(c, cnpj) },
		credenciais: { ...c.credenciais, dias_para_vencer: validade ? certificado.diasParaVencer(validade) : null },
		sugestoes: {
			numero_cliente: digitos(c.cedente).replace(/^0+/, ''),
			conta_corrente: digitos(c.conta.numero).replace(/^0+/, ''),
			agencia: digitos(c.conta.agencia),
		},
		chave_criptografia: cofre.disponivel(),
		bancos: bancos.disponiveis(),
	};
}

const ROTULOS = {
	banco: 'Banco', ambiente: 'Ambiente', numero_cliente: 'Código do beneficiário', modalidade: 'Modalidade', conta_corrente: 'Conta corrente',
	registro: 'Registro no banco', registrar_a_partir_de: 'Registrar títulos lançados a partir de', pix: 'Pix no boleto', enviar_pdf: 'PDF do banco',
	quem_nosso_numero: 'Quem gera o nosso número', seq_remessa: 'Próximo número de remessa', canal: 'Canal', layout_arquivo: 'Versão do layout (arquivo)', layout_lote: 'Versão do layout (lote)', arquivo_teste: 'Remessa de teste', proximo_nosso_numero: 'Próximo nosso número', ativo: 'Cobrança pelo SAX Web',
	certificado_origem: 'Certificado', client_id: 'Client ID', certificado: 'Certificado digital', login_api: 'Usuário e senha da API',
};

/**
 * Grava a configuração (422 com todos os problemas). dados: { banco, ambiente, numero_cliente, modalidade, conta_corrente,
 * registro, registrar_a_partir_de, pix, enviar_pdf, quem_nosso_numero, proximo_nosso_numero, certificado_origem,
 * client_id (só quando trocar), certificado: { arquivo (base64 do .pfx), senha } (só quando trocar), ativo }.
 * Devolve { antes, depois } para a auditoria.
 */
async function salvar(tipo, dados, usuario) {
	return b.emTransacao(null, async (t) => {
		const l = await lerLinha(tipo, t, { travar: true });
		if (!l) throw new ErroCobranca(404, `Tipo de recebimento ${tipo} não encontrado.`);
		const atual = montar(l);
		const erros = [];
		const v = (campo, padrao) => (dados[campo] === undefined ? padrao : dados[campo]);
		const novo = {
			banco: digitos(v('banco', atual.banco)).slice(0, 3),
			ambiente: v('ambiente', atual.ambiente) === 'T' ? 'T' : 'P',
			canal: v('canal', atual.canal) === 'CNAB240' ? 'CNAB240' : 'API',
			layout_arquivo: digitos(v('layout_arquivo', atual.layout_arquivo)).slice(0, 3),
			layout_lote: digitos(v('layout_lote', atual.layout_lote)).slice(0, 3),
			arquivo_teste: sn(v('arquivo_teste', atual.arquivo_teste)),
			seq_remessa: n(v('seq_remessa', atual.seq_remessa)) || atual.seq_remessa,
			numero_cliente: digitos(v('numero_cliente', atual.numero_cliente || digitos(atual.cedente).replace(/^0+/, ''))),
			modalidade: n(v('modalidade', atual.modalidade)) || 1,
			conta_corrente: digitos(v('conta_corrente', atual.conta_corrente || digitos(atual.conta.numero).replace(/^0+/, ''))),
			registro: v('registro', atual.registro) === 'M' ? 'M' : 'A',
			registrar_a_partir_de: data(v('registrar_a_partir_de', atual.registrar_a_partir_de)) || '',
			pix: sn(v('pix', atual.pix), 'S'),
			enviar_pdf: sn(v('enviar_pdf', atual.enviar_pdf)),
			quem_nosso_numero: v('quem_nosso_numero', atual.quem_nosso_numero) === 'B' ? 'B' : 'C',
			proximo_nosso_numero: n(v('proximo_nosso_numero', atual.proximo_nosso_numero)),
			certificado_origem: v('certificado_origem', atual.certificado_origem) === 'D' ? 'D' : 'P',
			ativo: sn(v('ativo', atual.ativo ? 'S' : 'N')),
		};
		let perfil = null;
		try { perfil = bancos.perfil(novo.banco); } catch (e) { erros.push(e.message); }
		const cnab = novo.canal === 'CNAB240';
		if (perfil && cnab && !(perfil.capacidades && perfil.capacidades.cnab240)) erros.push(`O ${perfil.nome} ainda não tem remessa CNAB 240 no SAX Web.`);
		if (perfil && !cnab && !perfil.criarCliente) erros.push(`O ${perfil.nome} não tem registro pela API: use o canal CNAB 240 (arquivo de remessa).`);
		// Pix no boleto só existe no registro pela API, e só nos bancos que têm
		if (cnab || (perfil && perfil.capacidades && perfil.capacidades.pix === false)) novo.pix = 'N';
		// Banco que não gera o nosso número pela API (Cresol): o SAX Web gera, como o desktop
		if (perfil && perfil.capacidades && perfil.capacidades.nossoNumeroBanco === false) novo.quem_nosso_numero = 'C';
		const porLogin = !cnab && credenciaisDo(perfil) === 'usuario_senha';
		// No CNAB o SAX Web gera o nosso número (o boleto é impresso pela empresa antes de ir ao banco)
		if (cnab) novo.quem_nosso_numero = 'C';
		// O banco recusa remessa com número menor ou igual ao último processado: o próximo número só avança
		if (novo.seq_remessa < atual.seq_remessa) erros.push(`O próximo número de remessa não pode voltar (hoje é ${atual.seq_remessa}).`);
		if (atual.conta.codigo === 0) erros.push('O tipo de recebimento não tem conta movimento: informe a conta do banco no tipo de recebimento.');
		else if (perfil && digitos(atual.conta.banco).slice(0, 3) !== perfil.codigo) erros.push(`A conta do tipo de recebimento (${atual.conta.nome}) não é do ${perfil.nome} (${perfil.codigo}).`);
		if (!novo.numero_cliente) erros.push('Informe o código do beneficiário no banco.');
		if (!novo.conta_corrente) erros.push('Informe a conta corrente do contrato.');
		if (novo.quem_nosso_numero === 'C') {
			if (!(novo.proximo_nosso_numero > 0)) erros.push('Informe o próximo nosso número.');
			else if (perfil && perfil.MAX_NOSSO_NUMERO && novo.proximo_nosso_numero > perfil.MAX_NOSSO_NUMERO) erros.push(`O nosso número do ${perfil.nome} vai até ${perfil.MAX_NOSSO_NUMERO}.`);
			if (novo.proximo_nosso_numero !== atual.proximo_nosso_numero) {
				// Não deixa voltar para um número já usado (nosso número repetido no banco)
				const [m] = await b.consultar(`SELECT IFNULL(MAX(NOSSO_NUMERO), 0) AS maior FROM ${T.titulo()} WHERE CONVENIO_ID = :c`, { c: atual.id || 0 }, t);
				const maiorDesktop = await maiorNossoNumeroGravado(t, atual.tipo, perfil);
				const maior = Math.max(n(m && m.maior), maiorDesktop);
				if (novo.proximo_nosso_numero <= maior) erros.push(`O próximo nosso número precisa ser maior que ${maior}, o maior já usado neste tipo de recebimento.`);
			}
		}
		// Credenciais novas
		const clientId = !porLogin && dados.client_id !== undefined ? texto(dados.client_id) : null;
		let usuarioApi = porLogin && dados.usuario_api !== undefined ? texto(dados.usuario_api) : '';
		let senhaApi = porLogin && dados.senha_api !== undefined ? String(dados.senha_api || '') : '';
		if (porLogin && (usuarioApi || senhaApi) && !(usuarioApi && senhaApi)) erros.push('Informe o usuário e a senha da API juntos.');
		// Ligar sem usuário e senha gravados: usa os do SAX desktop do tipo de recebimento (Cresol)
		if (porLogin && novo.ativo === 'S' && !usuarioApi && !senhaApi && !atual.credenciais.login_api) {
			const desk = await loginDesktop({ ...atual, banco: novo.banco }, t);
			if (desk) { usuarioApi = desk.usuario; senhaApi = desk.senha; } else erros.push(`Informe o usuário e a senha da API do ${perfil.nome}.`);
		}
		let cert = null;
		if (!porLogin && dados.certificado && dados.certificado.arquivo) {
			try {
				const aberto = certificado.abrir(Buffer.from(String(dados.certificado.arquivo), 'base64'), dados.certificado.senha || '');
				const problemas = certificado.conferir(aberto, '');
				if (problemas.length && problemas.some((p) => /vencido|começou/.test(p))) erros.push(...problemas.filter((p) => /vencido|começou/.test(p)));
				cert = { aberto, arquivo: String(dados.certificado.arquivo), senha: String(dados.certificado.senha || '') };
			} catch (e) {
				erros.push(e.message);
			}
		}
		if (novo.ativo === 'S' && !cnab && !porLogin) {
			if (clientId === '' || (!clientId && !atual.credenciais.client_id)) erros.push('Informe o client_id do aplicativo criado no portal do banco.');
			if (novo.certificado_origem === 'P' && !cert && !atual.credenciais.certificado_enviado) erros.push('Envie o certificado digital A1 (.pfx) do beneficiário.');
			if (novo.certificado_origem === 'D') {
				try { await certificadoDoDfe(atual.filial); } catch (e) { erros.push(e.message); }
			}
		}
		if (novo.ativo === 'S' && novo.registro === 'A' && !novo.registrar_a_partir_de) novo.registrar_a_partir_de = b.agora().data;
		if ((clientId || cert || usuarioApi) && !cofre.disponivel()) erros.push(cofre.SEM_CHAVE);
		if (erros.length) throw new ErroCobranca(422, erros.join(' '), { erros });

		const agora = agoraTexto();
		const campos = {
			BANCO: novo.banco, CANAL: novo.canal, AMBIENTE: novo.ambiente, LAYOUT_ARQUIVO: novo.layout_arquivo, LAYOUT_LOTE: novo.layout_lote, ARQUIVO_TESTE: novo.arquivo_teste, NUMERO_CLIENTE: novo.numero_cliente, MODALIDADE: novo.modalidade,
			CONTA_CORRENTE: novo.conta_corrente, REGISTRO: novo.registro, REGISTRAR_A_PARTIR_DE: novo.registrar_a_partir_de || null, PIX: novo.pix,
			ENVIAR_PDF: novo.enviar_pdf, CERTIFICADO_ORIGEM: novo.certificado_origem, ATIVO: novo.ativo, ATUALIZADO_EM: agora, ATUALIZADO_POR: n(usuario),
		};
		if (clientId) campos.CLIENT_ID_CIFRADO = cofre.cifrar('CLIENT_ID', atual.tipo, clientId);
		if (usuarioApi && senhaApi) {
			campos.USUARIO_API_CIFRADO = cofre.cifrar('USUARIO_API', atual.tipo, usuarioApi);
			campos.SENHA_API_CIFRADA = cofre.cifrar('SENHA_API', atual.tipo, senhaApi);
		}
		if (cert) {
			Object.assign(campos, {
				CERTIFICADO_CIFRADO: cofre.cifrar('CERTIFICADO', atual.tipo, cert.arquivo), CERTIFICADO_SENHA_CIFRADA: cofre.cifrar('SENHA', atual.tipo, cert.senha) || null,
				CERTIFICADO_TITULAR: texto(cert.aberto.titular).slice(0, 150), CERTIFICADO_DOCUMENTO: digitos(cert.aberto.cnpj).slice(0, 14),
				CERTIFICADO_VALIDADE: agoraTexto(new Date(cert.aberto.validade)),
			});
		}
		if (!atual.webhook.chave) campos.WEBHOOK_CHAVE = crypto.randomBytes(24).toString('hex');
		if (atual.id) {
			const sets = Object.keys(campos).map((k) => `${k} = :${k}`).join(', ');
			await b.executar(`UPDATE ${T.convenio()} SET ${sets} WHERE ID = :id`, { ...campos, id: atual.id }, t);
		} else {
			Object.assign(campos, { TIPO_RECEBIMENTO_ID: atual.tipo, CRIADO_EM: agora, CRIADO_POR: n(usuario) });
			const cols = Object.keys(campos);
			await b.inserir(`INSERT INTO ${T.convenio()} (${cols.join(', ')}) VALUES (${cols.map((k) => `:${k}`).join(', ')})`, campos, t);
		}
		const tipoCampos = { q: novo.quem_nosso_numero, s: novo.ativo, tipo: atual.tipo };
		let setProx = '';
		if (novo.quem_nosso_numero === 'C' && novo.proximo_nosso_numero !== atual.proximo_nosso_numero) { setProx = ', PROX_NOSSO_NUM = :p'; tipoCampos.p = novo.proximo_nosso_numero; }
		if (novo.seq_remessa > atual.seq_remessa) { setProx += ', SEQ_REMESSA = :sr'; tipoCampos.sr = novo.seq_remessa; }
		await b.executar(`UPDATE ${T.tipo()} SET QUEM_NOSSONUM = :q, COBRANCA_SAXWEB = :s${setProx}${novo.ativo === 'S' ? ", COBRANCA = 'S'" : ''} WHERE CODIGO = :tipo`, tipoCampos, t);
		const depois = await ler(tipo, t);
		return { antes: atual, depois };
	});
}

/** Maior nosso número que o desktop já gravou no tipo (NUM_BLOQUETO), para a sequência não voltar. */
async function maiorNossoNumeroGravado(t, tipo, perfil) {
	const linhas = await b.consultar(`SELECT NUM_BLOQUETO AS nb FROM ${T.receber()} WHERE TIPO_RECEBIMENTO = :tipo AND NUM_BLOQUETO <> ''
		ORDER BY LENGTH(NUM_BLOQUETO) DESC, NUM_BLOQUETO DESC LIMIT 20`, { tipo }, t);
	let maior = 0;
	for (const l of linhas) {
		const x = perfil ? perfil.lerNossoNumero(l.nb) : Number(digitos(l.nb));
		if (x > maior) maior = x;
	}
	return maior;
}

/** Certificado A1 da empresa enviado no Manifesto do destinatário: { certPem, chavePem, ... }. */
async function certificadoDoDfe(filial) {
	const dfe = require('../../fiscal/dfe/configuracao');
	let c;
	try { c = await dfe.ler(filial); } catch (e) { throw new ErroCobranca(422, 'O certificado da empresa ainda não foi enviado em Notas fiscais > Documentos recebidos (MD-e).'); }
	if (!c) throw new ErroCobranca(422, 'O certificado da empresa ainda não foi enviado em Notas fiscais > Documentos recebidos (MD-e).');
	try { return dfe.certificadoAberto(c); } catch (e) { throw new ErroCobranca(422, `Certificado da empresa (MD-e): ${e.message}`); }
}

/** Razão social e CNPJ da empresa do convênio (header da remessa). */
async function empresa(c, t = null) {
	const [e] = await b.consultar(`SELECT TRIM(RAZAO_SOCIAL) AS nome, CNPJ AS cnpj FROM ${T.empresa()} WHERE FILIAL = :f`, { f: c.filial }, t);
	if (!e) throw new ErroCobranca(422, `Empresa ${c.filial} do tipo de recebimento não encontrada.`);
	return { nome: texto(e.nome), cnpj: digitos(e.cnpj) };
}

/** Abre as credenciais e devolve o cliente da API do banco. */
const abertos = new Map();
async function cliente(c) {
	const perfil = bancos.perfil(c.banco);
	if (!perfil.criarCliente) throw new ErroCobranca(422, `O ${perfil.nome} não tem registro por API no SAX Web.`);
	const base = { chave: `${require('../../../utils/banco_empresa').prefixo()}:${c.id}`, tipo: c.tipo, ambiente: c.ambiente, numeroCliente: c.numero_cliente, modalidade: c.modalidade, contaCorrente: c.conta_corrente };
	if (credenciaisDo(perfil) === 'usuario_senha') {
		if (!c.cifrado.usuario || !c.cifrado.senhaApi) throw new ErroCobranca(422, `Informe o usuário e a senha da API do ${perfil.nome} no convênio.`);
		return { perfil, api: perfil.criarCliente({ ...base, usuario: cofre.decifrar('USUARIO_API', c.tipo, c.cifrado.usuario), senha: cofre.decifrar('SENHA_API', c.tipo, c.cifrado.senhaApi) }) };
	}
	const clientId = cofre.decifrar('CLIENT_ID', c.tipo, c.cifrado.clientId);
	let pem;
	if (c.certificado_origem === 'D') pem = await certificadoDoDfe(c.filial);
	else {
		if (!c.cifrado.pfx) throw new ErroCobranca(422, 'Envie o certificado digital A1 do beneficiário no convênio.');
		const chave = `${c.tipo}:${c.cifrado.pfx.length}:${String(c.cifrado.pfx).slice(-16)}`;
		pem = abertos.get(chave);
		if (!pem) {
			const pfx = Buffer.from(cofre.decifrar('CERTIFICADO', c.tipo, c.cifrado.pfx), 'base64');
			const senha = c.cifrado.senha ? cofre.decifrar('SENHA', c.tipo, c.cifrado.senha) : '';
			pem = certificado.abrir(pfx, senha);
			abertos.set(chave, pem);
		}
	}
	return {
		perfil,
		api: perfil.criarCliente({ ...base, clientId, certPem: pem.certPem, chavePem: pem.chavePem }),
	};
}

/** Resultado do último teste/conferência no convênio. */
async function anotar(id, campos, t = null) {
	const sets = Object.keys(campos).map((k) => `${k} = :${k}`).join(', ');
	await b.executar(`UPDATE ${T.convenio()} SET ${sets} WHERE ID = :id`, { ...campos, id }, t);
}

async function porChaveWebhook(chave) {
	if (!/^[a-f0-9]{48}$/.test(String(chave || ''))) return null;
	try {
		const [l] = await b.consultar(`SELECT TIPO_RECEBIMENTO_ID AS tipo FROM ${T.convenio()} WHERE WEBHOOK_CHAVE = :chave`, { chave });
		return l ? ler(l.tipo) : null;
	} catch (e) {
		if (semTabela(e)) return null;
		throw e;
	}
}

module.exports = { loginDesktop, empresa, ler, ativos, ativoDoTipo, salvar, paraTela, cliente, anotar, porChaveWebhook, urlWebhook, certificadoDoDfe, maiorNossoNumeroGravado, ROTULOS, montar };
