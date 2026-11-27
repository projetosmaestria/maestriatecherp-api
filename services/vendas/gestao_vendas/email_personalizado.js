const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const emailFinanceiro = require('../../../utils/email_financeiro');
const t = require('./tabelas');
const regras = require('./modelo_email_regras');
const modelos = require('./modelos_email');

/*
 * Enviar Email Personalizado (TFRM_EnviarEmailPersonalizado do desktop): um e-mail para os contatos de um cliente,
 * pelo servidor de e-mail do financeiro da empresa escolhida (utils/email_financeiro.js), com o texto montado a partir
 * de um modelo da Configuração de Email (tags trocadas pelos dados da empresa e do cliente) e até 5 anexos.
 * Registra o envio no log do usuário e no histórico de contatos do cliente (cad_clie_auditoria, STATUS 'EMAIL').
 * ctx: { empresas (liberadas; null = todas), filiais (condição dos modelos), usuario }.
 *
 * Diferenças do desktop (erros corrigidos):
 * - o cliente pode ser escolhido na própria tela (no desktop o campo ficava travado e, vindo do menu, o e-mail saía sem
 *   cliente);
 * - o formato do modelo (texto ou HTML) decide o corpo (no desktop uma variável sem valor escolhia ao acaso);
 * - os dados da empresa no texto são os da empresa que envia (o desktop misturava a empresa logada com a do servidor);
 * - a criptografia segue a configuração do e-mail do financeiro (o desktop lia a do fiscal);
 * - a falha no envio não fecha a tela nem perde o texto; o destinatário é obrigatório e conferido;
 * - escolher outro modelo não apaga os anexos; o limite de 5 anexos é respeitado.
 */

const EMAIL = emailFinanceiro.EMAIL_VALIDO;
const tx = (v) => String(v ?? '').trim();

/** Empresa (dados para as tags do texto). */
async function empresa(filial, tr = null) {
	const [e] = await b.consultar(`SELECT FILIAL filial, TRIM(RAZAO_SOCIAL) razao_social, TRIM(CNPJ) cnpj, TRIM(INSCRICAO) inscricao, TRIM(ENDERECO) endereco, TRIM(NUMERO) numero,
		TRIM(COMPLEMENTO) complemento, TRIM(BAIRRO) bairro, TRIM(CIDADE) cidade, TRIM(ESTADO) uf, TRIM(CEP) cep, TRIM(EMAIL) email
		FROM ${b.PRI()}.empresas WHERE FILIAL = :f`, { f: Number(filial) || 0 }, tr);
	return e || null;
}

/** Cliente com os contatos que têm e-mail (cli_cont e o e-mail do próprio cadastro), como o desktop. */
async function cliente(codigo, tr = null) {
	const [c] = await b.consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, TRIM(CPF) cpf, TRIM(RG) rg, TRIM(ENDERECO) endereco, TRIM(BAIRRO) bairro, TRIM(CIDADE) cidade, TRIM(ESTADO) uf,
		TRIM(CEP) cep, TRIM(TELEFONE_COM) telefone, TRIM(EMAIL) email FROM ${b.PUB()}.cad_clie WHERE CODIGO = :c`, { c: Number(codigo) || 0 }, tr);
	if (!c) throw new ErroBaixa(404, `Cliente ${Number(codigo) || ''} não encontrado.`);
	const cont = await b.consultar(`SELECT SEQUENCIA sequencia, TRIM(NOME) nome, TRIM(EMAIL) email FROM ${b.PUB()}.cli_cont WHERE CLIENTE = :c AND TRIM(IFNULL(EMAIL, '')) <> '' ORDER BY SEQUENCIA`, { c: c.codigo }, tr);
	const contatos = [
		...(tx(c.email) ? [{ sequencia: 0, nome: c.nome, email: tx(c.email) }] : []),
		...cont.map((x) => ({ sequencia: Number(x.sequencia) || 0, nome: x.nome || '', email: tx(x.email) })),
	].map((x) => ({ ...x, valido: x.email.split(/[;,]/).every((e) => EMAIL.test(e.trim())) }));
	return { ...c, codigo: Number(c.codigo), contatos };
}

/** Texto do modelo com os dados da empresa e do cliente (GerarModelo do desktop). */
async function montar({ modelo, empresa: filial, cliente: codCliente }, ctx) {
	const tr = ctx.tr || null;
	const m = await modelos.ler(modelo, ctx, tr);
	if (m.destinatario !== 'C') throw new ErroBaixa(422, 'Escolha um modelo para clientes.');
	const [e, c] = await Promise.all([empresa(filial, tr), Number(codCliente) ? cliente(codCliente, tr) : Promise.resolve({})]);
	if (!e) throw new ErroBaixa(404, `Empresa ${Number(filial) || ''} não encontrada.`);
	return { modelo: m.id, descricao: m.descricao, formato: m.formato, mensagem: regras.aplicar(m.configuracao, regras.valores({ empresa: e, cliente: c, hoje: b.agora().data })), tags_sem_valor: m.tags_sem_valor };
}

/** Confere o pedido de envio e devolve os dados limpos. */
function validar(body = {}, ctx) {
	const para = [...new Set(String(Array.isArray(body.para) ? body.para.join(';') : body.para || '').split(/[;,\s]+/).map((e) => e.trim().toLowerCase()).filter(Boolean))];
	const anexos = Array.isArray(body.anexos) ? body.anexos : [];
	const d = {
		empresa: Number(body.empresa) || 0, cliente: Number(body.cliente) || 0, modelo: Number(body.modelo) || 0, para,
		assunto: tx(body.assunto), mensagem: String(body.mensagem ?? ''), formato: String(body.formato || 'M').toUpperCase() === 'H' ? 'H' : 'M',
		anexos: anexos.map((a) => ({ filename: tx(a.nome).replace(/[\\/:*?"<>|]/g, '_').slice(0, 120) || 'anexo', content: Buffer.from(String(a.conteudo || ''), 'base64'), contentType: tx(a.tipo) || undefined })),
	};
	const problemas = [];
	if (!d.empresa) problemas.push('Escolha a empresa que envia.');
	else if (ctx.empresas && !ctx.empresas.includes(d.empresa)) problemas.push(`A empresa ${d.empresa} não está liberada para você.`);
	if (!d.cliente) problemas.push('Escolha o cliente.');
	if (!para.length) problemas.push('Informe o e-mail do destinatário.');
	const invalidos = para.filter((e) => !EMAIL.test(e));
	if (invalidos.length) problemas.push(`E-mail inválido: ${invalidos.join(', ')}.`);
	if (!d.assunto) problemas.push('Assunto em branco. Favor verificar!');
	if (d.assunto.length > t.LIMITES.assunto) problemas.push(`O assunto tem até ${t.LIMITES.assunto} caracteres.`);
	if (!d.mensagem.trim()) problemas.push('Escreva a mensagem.');
	if (d.mensagem.length > t.LIMITES.mensagem) problemas.push('A mensagem é grande demais.');
	if (d.anexos.length > t.LIMITES.anexos) problemas.push(`Máximo ${t.LIMITES.anexos} anexos.`);
	if (d.anexos.reduce((s, a) => s + a.content.length, 0) > t.LIMITES.anexosBytes) problemas.push('Os anexos passam de 10 MB.');
	if (d.anexos.some((a) => !a.content.length)) problemas.push('Há anexo vazio.');
	return { d, problemas };
}

/**
 * Envia. Devolve { para, texto_log }. `servico` pode trocar o envio (testes): { smtpFinanceiro, enviar }.
 * O registro (log e auditoria do cliente) fica para quem chama, só depois do envio aceito.
 */
async function enviar(body, ctx, servico = emailFinanceiro) {
	const { d, problemas } = validar(body, ctx);
	if (problemas.length) throw new ErroBaixa(422, problemas.join(' '));
	const c = await cliente(d.cliente, ctx.tr || null);
	const m = d.modelo ? await modelos.ler(d.modelo, ctx, ctx.tr || null) : null;
	const smtp = await servico.smtpFinanceiro(d.empresa);
	if (smtp.erro) throw new ErroBaixa(422, smtp.erro);
	// HTML: a mensagem vai como está (o modelo HTML já é HTML); texto: recebe a assinatura do e-mail da empresa
	const corpo = d.formato === 'H' ? { html: d.mensagem } : { texto: d.mensagem };
	const r = await servico.enviar(smtp, { para: d.para.join(', '), assunto: d.assunto, ...corpo, anexos: d.anexos });
	if (!r.ok) throw new ErroBaixa(502, r.erro);
	const texto = m ? `Enviado e-mail com a configuração modelo (${m.descricao}) para o cliente ${c.nome}` : `Enviado e-mail para o cliente ${c.nome}`;
	return { para: d.para, cliente: c, texto_log: texto, anexos: d.anexos.length };
}

/** Registro do contato no histórico do cliente (TAuditaCliente.RegistrarAuditoria do desktop). */
async function registrarContato({ cliente: cod, usuario, texto }, tr = null) {
	const agora = b.agora();
	await b.executar(`INSERT INTO ${b.PUB()}.cad_clie_auditoria (LIG_ID_USUARIO, LIG_ID_CLIENTE, REGISTRO, STATUS, MENSAGEM, DATA_REGISTRO, HORA_REGISTRO)
		VALUES (:usuario, :cliente, 'True', 'EMAIL', :texto, :data, :hora)`, { usuario, cliente: cod, texto: String(texto).slice(0, 5000), data: agora.data, hora: agora.hora }, tr);
}

module.exports = { empresa, cliente, montar, validar, enviar, registrarContato };
