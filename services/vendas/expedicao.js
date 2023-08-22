const CodRastreamento = require("../../models/vendas/codigo_rastreamento")
const Expedicao = require("../../models/vendas/expdicao")
const ExpedicaoFatur = require("../../models/vendas/expedicao_fatur")
const NotaFiscal = require("../../models/vendas/nota_fiscal")
const Empresa = require('../../models/parametro/empresa')

module.exports.list = async params => {
    let expedicoes = await Expedicao.findAll({ where: { responsavel: params.userId }})
    
    for(let i = 0; i < expedicoes.length; i++){
        expedicoes[i] = expedicoes[i].dataValues
        let fatur = await ExpedicaoFatur.findAll({ where: { expedicao: expedicoes[i].codigo }, order: [['sequencia', 'asc']]})
        
        expedicoes[i].notas = []
        for(let x = 0; x < fatur.length; x++){
            fatur[x] = fatur[x].dataValues
            let nota = await NotaFiscal.findOne({ where: {codigo: fatur[x].faturamento}})
            if(nota != null){
                expedicoes[i].notas.push(nota)
            }
        }
    }

    return expedicoes
}

module.exports.details = async params => {
    let expedicao = await Expedicao.findOne({ where: { codigo: params.codigo, responsavel: params.userId }})
    expedicao = expedicao.dataValues

    let empresa = await Empresa.findAll()
    empresa = empresa[0].dataValues

    expedicao.origem = [
        empresa.endereco,
        empresa.numero,
        empresa.complemento,
        empresa.bairro,
        empresa.cidade,
        empresa.estado,
        empresa.cep
    ].join(', ')

    let fatur = await ExpedicaoFatur.findAll({ where: { expedicao: expedicao.codigo }, order: [['sequencia', 'asc']]})
    
    expedicao.notas = []
    for(let x = 0; x < fatur.length; x++){
        fatur[x] = fatur[x].dataValues
        let nota = await NotaFiscal.findOne({ where: {codigo: fatur[x].faturamento}})
        if(nota != null){
            nota = nota.dataValues
            nota.codRastreamento = null
            let codRastreamento = await CodRastreamento.findOne({where: {cod_nf: nota.codigo}})
            if(codRastreamento != null){
                codRastreamento = codRastreamento.dataValues
                nota.codRastreamento = codRastreamento
            }
            
            expedicao.notas.push(nota)
        }
    }

    return expedicao
}

module.exports.nf_entregue = async params => {
    let codRastreamento = await CodRastreamento.findOne({where: {cod_nf: params.cod_nf}})
    if(codRastreamento == null){

		//codRastreamento.data_cadastro = new Date().toISOString().split('T')[0]
        let codRastreamento = {
            codigo: null,
            cod_orcamento: 0,
            cod_nf: params.cod_nf,
            cod_rastreio: 0,
            data_coleta: new Date().toISOString().split('T')[0],
            data_previsao_entrega: new Date().toISOString().split('T')[0],
            data_entrega: new Date().toISOString().split('T')[0],
            data_cadastro: new Date().toISOString().split('T')[0],
            observacoes: '',
            valor_declarado: 0,
        }
        
        response = await CodRastreamento.create(codRastreamento)
    }else{
        codRastreamento.data_entrega = new Date().toISOString().split('T')[0]
        response = await CodRastreamento.update(codRastreamento)
    }
    
    return response
}